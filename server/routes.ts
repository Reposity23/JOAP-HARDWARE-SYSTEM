import type { Express, Request, Response } from "express";
import { createServer, type Server } from "http";
import { Server as SocketIOServer } from "socket.io";
import bcrypt from "bcryptjs";
import cookieParser from "cookie-parser";
import { z } from "zod";

import { authMiddleware, adminOnly, generateToken, AuthRequest } from "./middleware/auth";
import User from "./models/User";
import UserSession from "./models/UserSession";
import Item from "./models/Item";
import Customer from "./models/Customer";
import Order from "./models/Order";
import BillingPayment from "./models/BillingPayment";
import InventoryLog from "./models/InventoryLog";
import AccountingAccount from "./models/AccountingAccount";
import GeneralLedgerEntry from "./models/GeneralLedgerEntry";
import SystemLog from "./models/SystemLog";
import Settings from "./models/Settings";

import {
  loginSchema,
  createUserSchema,
  createItemSchema,
  createCustomerSchema,
  createOrderSchema,
  logPaymentSchema,
  inventoryLogSchema,
  settingsSchema,
  ledgerEntrySchema,
} from "@shared/schema";

let io: SocketIOServer;

function emitEvent(event: string, data?: any) {
  if (io) io.emit(event, data);
}

async function logAction(action: string, actor: string, target = "", metadata: Record<string, any> = {}) {
  await SystemLog.create({ action, actor, target, metadata });
}

function ok(res: Response, data: any) {
  return res.json({ success: true, data });
}

function fail(res: Response, status: number, error: string, fieldErrors?: Record<string, string>) {
  return res.status(status).json({ success: false, error, fieldErrors });
}

export async function registerRoutes(httpServer: Server, app: Express): Promise<Server> {
  app.use(cookieParser());

  io = new SocketIOServer(httpServer, { cors: { origin: "*" } });

  // ─── AUTH ───────────────────────────────────────────────
  app.post("/api/auth/login", async (req: Request, res: Response) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Validation failed");

      const { username, password } = parsed.data;
      const user = await User.findOne({ username: username.toLowerCase() });
      if (!user) return fail(res, 401, "Invalid credentials");
      if (!user.isActive) return fail(res, 403, "Account is inactive");

      const valid = await bcrypt.compare(password, user.password);
      if (!valid) return fail(res, 401, "Invalid credentials");

      const token = generateToken({ _id: user._id.toString(), username: user.username, role: user.role });
      await UserSession.create({ userId: user._id, token, isActive: true });

      await logAction("USER_LOGIN", user.username, user.username);

      res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: 86400000 });
      return ok(res, {
        token,
        user: { _id: user._id, username: user.username, role: user.role, isActive: user.isActive },
      });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/auth/logout", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const token = req.headers.authorization?.slice(7) || req.cookies?.token;
      if (token) await UserSession.updateOne({ token }, { isActive: false });
      await logAction("USER_LOGOUT", req.user!.username);
      res.clearCookie("token");
      return ok(res, { message: "Logged out" });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/auth/me", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const user = await User.findById(req.user!._id).select("-password");
      if (!user) return fail(res, 404, "User not found");
      return ok(res, { user });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── DASHBOARD ──────────────────────────────────────────
  app.get("/api/dashboard/stats", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const [
        totalOrdersToday,
        completedOrders,
        pendingPayments,
        pendingReleases,
        todayPayments,
        allPayments,
        activeUsers,
        totalItems,
        items,
      ] = await Promise.all([
        Order.countDocuments({ createdAt: { $gte: todayStart } }),
        Order.countDocuments({ currentStatus: "Completed" }),
        Order.countDocuments({ currentStatus: "Pending Payment" }),
        Order.countDocuments({ currentStatus: { $in: ["Paid", "Pending Release"] } }),
        BillingPayment.aggregate([
          { $match: { paymentDate: { $gte: todayStart } } },
          { $group: { _id: null, total: { $sum: "$amountPaid" } } },
        ]),
        BillingPayment.aggregate([{ $group: { _id: null, total: { $sum: "$amountPaid" } } }]),
        UserSession.countDocuments({ isActive: true, lastActivity: { $gte: new Date(Date.now() - 3600000) } }),
        Item.countDocuments(),
        Item.find().lean(),
      ]);

      const settings = await Settings.findOne();
      const reorderThreshold = settings?.reorderThreshold ?? 10;
      const lowStockThreshold = settings?.lowStockThreshold ?? 20;

      const criticalStock = items.filter((i) => i.currentQuantity <= reorderThreshold).length;
      const lowStock = items.filter((i) => i.currentQuantity > reorderThreshold && i.currentQuantity <= lowStockThreshold).length;
      const totalInventoryValue = items.reduce((sum, i) => sum + i.unitPrice * i.currentQuantity, 0);

      return ok(res, {
        totalOrdersToday,
        completedOrders,
        pendingPayments,
        pendingReleases,
        todayRevenue: todayPayments[0]?.total || 0,
        totalRevenue: allPayments[0]?.total || 0,
        activeUsers,
        totalItems,
        criticalStock,
        lowStock,
        totalInventoryValue,
      });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/dashboard/revenue-chart", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
      const data = await BillingPayment.aggregate([
        { $match: { paymentDate: { $gte: thirtyDaysAgo } } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$paymentDate" } },
            revenue: { $sum: "$amountPaid" },
          },
        },
        { $sort: { _id: 1 } },
      ]);
      return ok(res, data.map((d) => ({ date: d._id, revenue: d.revenue })));
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/dashboard/orders-by-status", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      const data = await Order.aggregate([
        { $group: { _id: "$currentStatus", count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]);
      return ok(res, data.map((d) => ({ status: d._id, count: d.count })));
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/dashboard/inventory-status", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      const settings = await Settings.findOne();
      const reorderThreshold = settings?.reorderThreshold ?? 10;
      const lowThreshold = settings?.lowStockThreshold ?? 20;
      const items = await Item.find().lean();
      const critical = items.filter((i) => i.currentQuantity <= reorderThreshold).length;
      const low = items.filter((i) => i.currentQuantity > reorderThreshold && i.currentQuantity <= lowThreshold).length;
      const normal = items.filter((i) => i.currentQuantity > lowThreshold).length;
      return ok(res, [
        { name: "Critical", value: critical },
        { name: "Low", value: low },
        { name: "Normal", value: normal },
      ]);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── ADMIN USERS ────────────────────────────────────────
  app.get("/api/admin/users", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const { search, role, status, page = "1", pageSize = "10" } = req.query as Record<string, string>;
      const filter: any = {};
      if (search) filter.username = { $regex: search, $options: "i" };
      if (role) filter.role = role;
      if (status === "active") filter.isActive = true;
      if (status === "inactive") filter.isActive = false;

      const skip = (parseInt(page) - 1) * parseInt(pageSize);
      const [users, total] = await Promise.all([
        User.find(filter).select("-password").sort({ createdAt: -1 }).skip(skip).limit(parseInt(pageSize)),
        User.countDocuments(filter),
      ]);

      const userIds = users.map((u) => u._id);
      const lastSessions = await UserSession.aggregate([
        { $match: { userId: { $in: userIds } } },
        { $sort: { lastActivity: -1 } },
        { $group: { _id: "$userId", lastLogin: { $first: "$lastActivity" } } },
      ]);
      const sessionMap = new Map(lastSessions.map((s) => [s._id.toString(), s.lastLogin]));

      const usersWithLogin = users.map((u) => ({
        ...u.toObject(),
        lastLogin: sessionMap.get(u._id.toString()) || null,
      }));

      return ok(res, { users: usersWithLogin, total, page: parseInt(page), pageSize: parseInt(pageSize) });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/admin/users", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = createUserSchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Validation failed", Object.fromEntries(parsed.error.errors.map((e) => [e.path.join("."), e.message])));

      const existing = await User.findOne({ username: parsed.data.username.toLowerCase() });
      if (existing) return fail(res, 409, "Username already exists");

      const hashed = await bcrypt.hash(parsed.data.password, 10);
      const user = await User.create({ ...parsed.data, username: parsed.data.username.toLowerCase(), password: hashed });
      await logAction("USER_CREATED", req.user!.username, user.username, { role: user.role });
      emitEvent("USER_CREATED");
      return ok(res, { _id: user._id, username: user.username, role: user.role, isActive: user.isActive });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.patch("/api/admin/users/:id/status", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const user = await User.findByIdAndUpdate(req.params.id, { isActive: req.body.isActive }, { new: true }).select("-password");
      if (!user) return fail(res, 404, "User not found");
      if (!req.body.isActive) await UserSession.updateMany({ userId: user._id }, { isActive: false });
      await logAction("USER_STATUS_CHANGED", req.user!.username, user.username, { isActive: user.isActive });
      return ok(res, user);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.patch("/api/admin/users/:id/role", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const user = await User.findByIdAndUpdate(req.params.id, { role: req.body.role }, { new: true }).select("-password");
      if (!user) return fail(res, 404, "User not found");
      await logAction("USER_ROLE_CHANGED", req.user!.username, user.username, { role: user.role });
      return ok(res, user);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/admin/users/:id/reset-password", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const tempPass = Math.random().toString(36).slice(-8);
      const hashed = await bcrypt.hash(tempPass, 10);
      const user = await User.findByIdAndUpdate(req.params.id, { password: hashed }).select("-password");
      if (!user) return fail(res, 404, "User not found");
      await logAction("USER_PASSWORD_RESET", req.user!.username, user.username);
      return ok(res, { temporaryPassword: tempPass });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── ITEMS ──────────────────────────────────────────────
  app.get("/api/items", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { search, category, page = "1", pageSize = "20" } = req.query as Record<string, string>;
      const filter: any = {};
      if (search) filter.$or = [{ itemName: { $regex: search, $options: "i" } }, { barcode: { $regex: search, $options: "i" } }];
      if (category) filter.category = category;

      const skip = (parseInt(page) - 1) * parseInt(pageSize);
      const [items, total] = await Promise.all([
        Item.find(filter).sort({ itemName: 1 }).skip(skip).limit(parseInt(pageSize)),
        Item.countDocuments(filter),
      ]);
      return ok(res, { items, total, page: parseInt(page), pageSize: parseInt(pageSize) });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/items/all", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      const items = await Item.find().sort({ itemName: 1 }).lean();
      return ok(res, items);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/items/categories", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      const categories = await Item.distinct("category");
      return ok(res, categories);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/items", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = createItemSchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Validation failed", Object.fromEntries(parsed.error.errors.map((e) => [e.path.join("."), e.message])));

      const item = await Item.create(parsed.data);

      if (item.currentQuantity > 0) {
        await InventoryLog.create({
          itemId: item._id,
          itemName: item.itemName,
          type: "restock",
          quantity: item.currentQuantity,
          reason: "Initial stock",
          actor: req.user!.username,
        });
      }

      await logAction("ITEM_CREATED", req.user!.username, item.itemName);
      emitEvent("INVENTORY_LOG_CREATED");
      return ok(res, item);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.patch("/api/items/:id", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { unitPrice } = req.body;
      if (unitPrice !== undefined && unitPrice < 0) return fail(res, 400, "Price cannot be negative");
      const item = await Item.findByIdAndUpdate(req.params.id, { unitPrice }, { new: true });
      if (!item) return fail(res, 404, "Item not found");
      await logAction("ITEM_PRICE_ADJUSTED", req.user!.username, item.itemName, { unitPrice });
      emitEvent("INVENTORY_LOG_CREATED");
      return ok(res, item);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── INVENTORY LOGS ─────────────────────────────────────
  app.get("/api/inventory-logs", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { itemId, page = "1", pageSize = "20" } = req.query as Record<string, string>;
      const filter: any = {};
      if (itemId) filter.itemId = itemId;

      const skip = (parseInt(page) - 1) * parseInt(pageSize);
      const [logs, total] = await Promise.all([
        InventoryLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(parseInt(pageSize)),
        InventoryLog.countDocuments(filter),
      ]);
      return ok(res, { logs, total });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/inventory-logs", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = inventoryLogSchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Validation failed");

      const item = await Item.findById(parsed.data.itemId);
      if (!item) return fail(res, 404, "Item not found");

      const quantityChange = parsed.data.type === "deduction" ? -Math.abs(parsed.data.quantity) : parsed.data.quantity;

      if (item.currentQuantity + quantityChange < 0) {
        return fail(res, 400, `Insufficient stock. Current: ${item.currentQuantity}`);
      }

      item.currentQuantity += quantityChange;
      await item.save();

      const logEntry = await InventoryLog.create({
        ...parsed.data,
        quantity: quantityChange,
        itemName: item.itemName,
        actor: req.user!.username,
      });

      await logAction("INVENTORY_LOG_CREATED", req.user!.username, item.itemName, { type: parsed.data.type, quantity: quantityChange });
      emitEvent("INVENTORY_LOG_CREATED", { itemId: item._id });
      return ok(res, logEntry);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── CUSTOMERS ──────────────────────────────────────────
  app.get("/api/customers", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { search } = req.query as Record<string, string>;
      const filter: any = {};
      if (search) filter.name = { $regex: search, $options: "i" };
      const customers = await Customer.find(filter).sort({ name: 1 });
      return ok(res, customers);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/customers", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = createCustomerSchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Validation failed");
      const customer = await Customer.create(parsed.data);
      return ok(res, customer);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── ORDERS ─────────────────────────────────────────────
  app.get("/api/orders", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { status, search, page = "1", pageSize = "20" } = req.query as Record<string, string>;
      const filter: any = {};
      if (status) filter.currentStatus = status;
      if (search) filter.$or = [
        { trackingNumber: { $regex: search, $options: "i" } },
        { customerName: { $regex: search, $options: "i" } },
      ];

      const skip = (parseInt(page) - 1) * parseInt(pageSize);
      const [orders, total] = await Promise.all([
        Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(parseInt(pageSize)),
        Order.countDocuments(filter),
      ]);
      return ok(res, { orders, total, page: parseInt(page), pageSize: parseInt(pageSize) });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/orders/:id", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const order = await Order.findById(req.params.id);
      if (!order) return fail(res, 404, "Order not found");
      const payments = await BillingPayment.find({ orderId: order._id }).sort({ createdAt: -1 });
      return ok(res, { order, payments });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/orders", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = createOrderSchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Validation failed", Object.fromEntries(parsed.error.errors.map((e) => [e.path.join("."), e.message])));
      if (!parsed.data.items || parsed.data.items.length === 0) return fail(res, 400, "At least one item is required");

      const items = parsed.data.items.map((i) => ({
        ...i,
        lineTotal: i.quantity * i.unitPrice,
      }));
      const totalAmount = items.reduce((sum, i) => sum + i.lineTotal, 0);
      const trackingNumber = `JOAP-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

      const order = await Order.create({
        trackingNumber,
        ...(parsed.data.customerId ? { customerId: parsed.data.customerId } : {}),
        customerName: parsed.data.customerName,
        items,
        totalAmount,
        sourceChannel: parsed.data.sourceChannel,
        notes: parsed.data.notes,
        currentStatus: "Pending Payment",
        statusHistory: [{ status: "Pending Payment", timestamp: new Date(), actor: req.user!.username, note: "Order created" }],
      });

      await logAction("ORDER_CREATED", req.user!.username, order.trackingNumber, { totalAmount });
      emitEvent("ORDER_CREATED", { orderId: order._id });
      return ok(res, order);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── BILLING & PAYMENT ─────────────────────────────────
  app.get("/api/billing", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { page = "1", pageSize = "20" } = req.query as Record<string, string>;
      const skip = (parseInt(page) - 1) * parseInt(pageSize);
      const [payments, total] = await Promise.all([
        BillingPayment.find().sort({ createdAt: -1 }).skip(skip).limit(parseInt(pageSize)),
        BillingPayment.countDocuments(),
      ]);
      return ok(res, { payments, total });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/billing/pay", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = logPaymentSchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Validation failed", Object.fromEntries(parsed.error.errors.map((e) => [e.path.join("."), e.message])));

      const order = await Order.findById(parsed.data.orderId);
      if (!order) return fail(res, 404, "Order not found");
      if (order.currentStatus !== "Pending Payment") return fail(res, 400, "Order is not pending payment");

      const existingRef = await BillingPayment.findOne({ gcashReferenceNumber: parsed.data.gcashReferenceNumber });
      if (existingRef) return fail(res, 409, "Duplicate GCash reference number");

      if (parsed.data.amountPaid < order.totalAmount) return fail(res, 400, `Payment must be at least ${order.totalAmount}`);

      const payment = await BillingPayment.create({
        ...parsed.data,
        paymentDate: parsed.data.paymentDate ? new Date(parsed.data.paymentDate) : new Date(),
        loggedBy: req.user!.username,
      });

      order.currentStatus = "Pending Release";
      order.statusHistory.push(
        { status: "Paid", timestamp: new Date(), actor: req.user!.username, note: `Payment of ${parsed.data.amountPaid} received via ${parsed.data.paymentMethod}` },
        { status: "Pending Release", timestamp: new Date(), actor: req.user!.username, note: "Payment confirmed, awaiting release" }
      );
      await order.save();

      await GeneralLedgerEntry.create([
        { date: new Date(), accountName: "Cash/GCash", debit: parsed.data.amountPaid, credit: 0, description: `Payment for order ${order.trackingNumber}`, referenceType: "payment", referenceId: payment._id.toString(), actor: req.user!.username },
        { date: new Date(), accountName: "Sales Revenue", debit: 0, credit: parsed.data.amountPaid, description: `Revenue from order ${order.trackingNumber}`, referenceType: "payment", referenceId: payment._id.toString(), actor: req.user!.username },
      ]);

      await logAction("PAYMENT_LOGGED", req.user!.username, order.trackingNumber, { amount: parsed.data.amountPaid });
      emitEvent("PAYMENT_LOGGED", { orderId: order._id });
      emitEvent("ORDER_STATUS_APPENDED", { orderId: order._id, status: "Pending Release" });
      emitEvent("LEDGER_POSTED");
      return ok(res, { payment, order });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── ORDER RELEASE ──────────────────────────────────────
  app.post("/api/orders/:id/release", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const order = await Order.findById(req.params.id);
      if (!order) return fail(res, 404, "Order not found");
      if (!["Paid", "Pending Release"].includes(order.currentStatus)) {
        return fail(res, 400, "Order must be Paid or Pending Release to release items");
      }

      const insufficientItems: string[] = [];
      for (const oi of order.items) {
        const item = await Item.findById(oi.itemId);
        if (!item || item.currentQuantity < oi.quantity) {
          insufficientItems.push(`${oi.itemName}: need ${oi.quantity}, have ${item?.currentQuantity ?? 0}`);
        }
      }
      if (insufficientItems.length > 0) {
        return fail(res, 400, `Insufficient stock: ${insufficientItems.join("; ")}`);
      }

      for (const oi of order.items) {
        const item = await Item.findById(oi.itemId);
        if (item) {
          item.currentQuantity -= oi.quantity;
          await item.save();
          await InventoryLog.create({
            itemId: item._id,
            itemName: item.itemName,
            type: "deduction",
            quantity: -oi.quantity,
            reason: `Released for order ${order.trackingNumber}`,
            actor: req.user!.username,
          });
        }
      }

      order.currentStatus = "Completed";
      order.statusHistory.push(
        { status: "Released", timestamp: new Date(), actor: req.user!.username, note: "Items released from inventory" },
        { status: "Completed", timestamp: new Date(), actor: req.user!.username, note: "Order fulfilled" }
      );
      await order.save();

      await logAction("ORDER_RELEASED", req.user!.username, order.trackingNumber);
      emitEvent("ORDER_RELEASED", { orderId: order._id });
      emitEvent("INVENTORY_LOG_CREATED");
      return ok(res, { order, message: "Order released. Inventory updated. Revenue updated." });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── ACCOUNTING ─────────────────────────────────────────
  app.get("/api/accounting/accounts", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      const accounts = await AccountingAccount.find().sort({ accountCode: 1 });
      return ok(res, accounts);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/accounting/ledger", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { startDate, endDate, page = "1", pageSize = "20" } = req.query as Record<string, string>;
      const filter: any = {};
      if (startDate || endDate) {
        filter.date = {};
        if (startDate) filter.date.$gte = new Date(startDate);
        if (endDate) filter.date.$lte = new Date(endDate);
      }
      const skip = (parseInt(page) - 1) * parseInt(pageSize);
      const [entries, total] = await Promise.all([
        GeneralLedgerEntry.find(filter).sort({ date: -1 }).skip(skip).limit(parseInt(pageSize)),
        GeneralLedgerEntry.countDocuments(filter),
      ]);
      return ok(res, { entries, total });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/accounting/ledger", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = ledgerEntrySchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Validation failed");
      const entry = await GeneralLedgerEntry.create({ ...parsed.data, date: new Date(parsed.data.date), actor: req.user!.username });
      await logAction("LEDGER_POSTED", req.user!.username, entry.accountName, { debit: entry.debit, credit: entry.credit });
      emitEvent("LEDGER_POSTED");
      return ok(res, entry);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/accounting/summary", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      const entries = await GeneralLedgerEntry.find().lean();
      const summary: Record<string, { debit: number; credit: number }> = {};
      for (const e of entries) {
        if (!summary[e.accountName]) summary[e.accountName] = { debit: 0, credit: 0 };
        summary[e.accountName].debit += e.debit;
        summary[e.accountName].credit += e.credit;
      }
      return ok(res, Object.entries(summary).map(([name, vals]) => ({ accountName: name, ...vals, net: vals.debit - vals.credit })));
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── REPORTS ────────────────────────────────────────────
  app.get("/api/reports/sales", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { startDate, endDate } = req.query as Record<string, string>;
      const filter: any = {};
      if (startDate || endDate) {
        filter.paymentDate = {};
        if (startDate) filter.paymentDate.$gte = new Date(startDate);
        if (endDate) filter.paymentDate.$lte = new Date(endDate);
      }
      const payments = await BillingPayment.find(filter).sort({ paymentDate: -1 }).lean();
      const totalRevenue = payments.reduce((s, p) => s + p.amountPaid, 0);
      return ok(res, { payments, totalRevenue, count: payments.length });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/reports/inventory", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      const items = await Item.find().sort({ itemName: 1 }).lean();
      const totalValue = items.reduce((s, i) => s + i.unitPrice * i.currentQuantity, 0);
      return ok(res, { items, totalValue, count: items.length });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.get("/api/reports/forecast", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      const ninetyDaysAgo = new Date(Date.now() - 90 * 86400000);
      const data = await BillingPayment.aggregate([
        { $match: { paymentDate: { $gte: ninetyDaysAgo } } },
        { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$paymentDate" } }, revenue: { $sum: "$amountPaid" } } },
        { $sort: { _id: 1 } },
      ]);

      const values = data.map((d) => d.revenue);
      const forecast: { date: string; actual?: number; forecast?: number }[] = data.map((d) => ({ date: d._id, actual: d.revenue }));

      if (values.length >= 3) {
        const windowSize = Math.min(7, values.length);
        const lastValues = values.slice(-windowSize);
        const avg = lastValues.reduce((s, v) => s + v, 0) / lastValues.length;
        const trend = values.length > 1 ? (values[values.length - 1] - values[0]) / values.length : 0;

        for (let i = 1; i <= 14; i++) {
          const futureDate = new Date(Date.now() + i * 86400000);
          const forecastValue = Math.max(0, avg + trend * i * 0.5 + (Math.random() - 0.5) * avg * 0.1);
          forecast.push({
            date: futureDate.toISOString().split("T")[0],
            forecast: Math.round(forecastValue * 100) / 100,
          });
        }
      }

      return ok(res, forecast);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── SYSTEM LOGS ────────────────────────────────────────
  app.get("/api/system-logs", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const { action, page = "1", pageSize = "20" } = req.query as Record<string, string>;
      const filter: any = {};
      if (action) filter.action = action;
      const skip = (parseInt(page) - 1) * parseInt(pageSize);
      const [logs, total] = await Promise.all([
        SystemLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(parseInt(pageSize)),
        SystemLog.countDocuments(filter),
      ]);
      return ok(res, { logs, total });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── SETTINGS ───────────────────────────────────────────
  app.get("/api/settings", authMiddleware, async (_req: AuthRequest, res: Response) => {
    try {
      let settings = await Settings.findOne();
      if (!settings) settings = await Settings.create({ companyName: "JOAP Hardware Trading" });
      return ok(res, settings);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.patch("/api/settings", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const parsed = settingsSchema.safeParse(req.body);
      if (!parsed.success) return fail(res, 400, "Validation failed");
      const settings = await Settings.findOneAndUpdate({}, parsed.data, { new: true, upsert: true });
      await logAction("SETTINGS_CHANGED", req.user!.username, "", parsed.data);
      return ok(res, settings);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── SEARCH ─────────────────────────────────────────────
  app.get("/api/search", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { q } = req.query as Record<string, string>;
      if (!q || q.length < 2) return ok(res, { results: [] });

      const regex = { $regex: q, $options: "i" };
      const [items, customers, orders] = await Promise.all([
        Item.find({ $or: [{ itemName: regex }, { category: regex }, { barcode: regex }] }).limit(5).lean(),
        Customer.find({ $or: [{ name: regex }, { email: regex }, { phone: regex }] }).limit(5).lean(),
        Order.find({ $or: [{ trackingNumber: regex }, { customerName: regex }] }).limit(5).lean(),
      ]);

      const results = [
        ...items.map((i) => ({ type: "item" as const, id: i._id, label: i.itemName, sublabel: i.category })),
        ...customers.map((c) => ({ type: "customer" as const, id: c._id, label: c.name, sublabel: c.phone })),
        ...orders.map((o) => ({ type: "order" as const, id: o._id, label: o.trackingNumber, sublabel: o.customerName })),
      ];
      return ok(res, { results });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── MAINTENANCE (backup/restore) ──────────────────────
  app.get("/api/maintenance/backup", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const [items, customers, orders, payments, inventoryLogs, accounts, ledger, settings, systemLogs] =
        await Promise.all([
          Item.find().lean(),
          Customer.find().lean(),
          Order.find().lean(),
          BillingPayment.find().lean(),
          InventoryLog.find().lean(),
          AccountingAccount.find().lean(),
          GeneralLedgerEntry.find().lean(),
          Settings.find().lean(),
          SystemLog.find().lean(),
        ]);

      await logAction("BACKUP_CREATED", req.user!.username);
      return ok(res, { items, customers, orders, payments, inventoryLogs, accounts, ledger, settings, systemLogs, exportDate: new Date() });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── HELP / FEEDBACK ───────────────────────────────────
  app.post("/api/feedback", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { message, category } = req.body;
      if (!message) return fail(res, 400, "Message is required");
      await SystemLog.create({ action: "FEEDBACK_SUBMITTED", actor: req.user!.username, target: category || "general", metadata: { message } });
      return ok(res, { message: "Feedback submitted" });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  // ─── MESSAGES ──────────────────────────────────────────
  app.get("/api/messages", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const messages = await SystemLog.find({ action: "EMPLOYEE_MESSAGE" }).sort({ createdAt: -1 }).limit(50).lean();
      return ok(res, messages);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.post("/api/messages", authMiddleware, async (req: AuthRequest, res: Response) => {
    try {
      const { subject, message } = req.body;
      if (!subject || !message) return fail(res, 400, "Subject and message required");
      await SystemLog.create({
        action: "EMPLOYEE_MESSAGE",
        actor: req.user!.username,
        target: "admin",
        metadata: { subject, message },
      });
      return ok(res, { message: "Message sent" });
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  app.patch("/api/messages/:id/read", authMiddleware, adminOnly, async (req: AuthRequest, res: Response) => {
    try {
      const log = await SystemLog.findByIdAndUpdate(req.params.id, { "metadata.read": true }, { new: true });
      if (!log) return fail(res, 404, "Message not found");
      return ok(res, log);
    } catch (err: any) {
      return fail(res, 500, err.message);
    }
  });

  return httpServer;
}

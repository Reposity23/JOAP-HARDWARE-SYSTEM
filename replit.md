# JOAP Hardware Trading - Supplier Management System

## Overview
A web-based Supplier Management System for JOAP Hardware Trading with Accounting System. Built with React + TypeScript (Vite) frontend, Express backend, and MongoDB (Mongoose) database.

## Architecture
- **Frontend**: React + TypeScript + Vite + TailwindCSS + shadcn/ui
- **Backend**: Express + TypeScript + Mongoose
- **Database**: MongoDB (hosted on Railway)
- **Auth**: JWT tokens stored in localStorage + httpOnly cookies
- **Routing**: wouter (frontend), Express Router (backend)
- **State Management**: @tanstack/react-query
- **Charts**: Recharts

## Credentials
- Admin: username=`admin`, password=`admin123`
- Employee: username=`employee`, password=`employee123`

## Project Structure
```
client/src/
  App.tsx              - Main app with routing, layout, logout confirmation, global search
  lib/auth.tsx         - Auth context (login/logout/token)
  lib/queryClient.ts   - API request helpers with JWT
  lib/settings-context.tsx - SettingsProvider (font, color theme, gradient)
  components/
    app-sidebar.tsx    - Navigation sidebar with gradient support
    ui/                - shadcn/ui components
  pages/
    login.tsx          - Login page
    dashboard.tsx      - Dashboard with clickable stats and charts
    inventory.tsx      - Inventory management with price adjust
    orders.tsx         - Orders with tabs
    order-detail.tsx   - Single order view
    billing.tsx        - Billing with advanced search (date/orderID/gcash/reference)
    users.tsx          - Admin user management with online status, confirmations
    accounting.tsx     - Chart of accounts & ledger
    reports.tsx        - Reports with export
    settings.tsx       - System settings (fonts, colors, gradients)
    about.tsx          - About page
    help.tsx           - Help with 20 FAQs and employee messaging
    system-logs.tsx    - Audit logs with readable format and detail dialogs
    maintenance.tsx    - Backup/export

server/
  index.ts             - Express server entry
  db.ts                - MongoDB connection
  routes.ts            - All API routes (30+ endpoints)
  seed.ts              - Database seeding
  middleware/auth.ts   - JWT auth middleware
  models/              - Mongoose models (User, Item, Order, etc.)

shared/
  schema.ts            - Zod schemas & TypeScript interfaces
```

## Recent Changes (2026-02-21)
- Fixed Users page: correct API routes (/api/admin/users/*), online status dots, 3s confirmation dialogs, last admin protection, password display after creation/reset
- Fixed Inventory page: removed barcode field, added price adjustment (PATCH /api/items/:id), deduction validation, FormLabel context error fixed
- Fixed Orders: customerName schema now uses .default("") to prevent validation failures
- Fixed Dashboard: pie chart dataKey/nameKey corrected, all stat cards now clickable with navigation
- Billing page: advanced search with tabs (Date, Order ID, GCash #, Reference #), autocomplete, click-to-view detail dialogs
- System Logs: readable format (natural language descriptions), clickable detail dialogs, search with auto-predict
- Settings: font selection (10 Google Fonts), color theme (10 options), gradient sidebar background (11 options)
- Help page: expanded to 20 FAQs, employee-to-admin messaging system
- App layout: logout confirmation dialog, functional global search with dropdown results
- New backend routes: PATCH /api/items/:id, GET/POST /api/messages, PATCH /api/messages/:id/read

## Key Design Decisions
- **Append-only**: Inventory logs, order status history, and ledger entries cannot be edited/deleted
- **Direct Save**: All actions persist immediately to MongoDB
- **Role-based access**: ADMIN has full access; EMPLOYEE can manage inventory, orders, billing
- **JWT Auth**: Tokens stored in localStorage and sent via Authorization header
- **Online status**: Green dot if lastLogin within 5 minutes, gray otherwise
- **Confirmation dialogs**: 3-second countdown timer on destructive actions (deactivate, role change)
- **Settings context**: SettingsProvider applies font, color, gradient globally via CSS variables

## API Response Format
All API endpoints return: `{ success: boolean, data: ..., error?: string }`

## Environment Variables
- `MONGODB_URI` - MongoDB connection string
- `SESSION_SECRET` - JWT signing secret

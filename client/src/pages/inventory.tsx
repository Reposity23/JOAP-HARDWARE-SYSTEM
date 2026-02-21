import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Package,
  AlertCircle,
  AlertTriangle,
  Archive,
  Plus,
  Search,
  RefreshCw,
  Loader2,
} from "lucide-react";
import { createItemSchema, inventoryLogSchema, type CreateItemInput, type InventoryLogInput, type IItem } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

function getStockStatus(item: IItem) {
  if (item.currentQuantity <= 0) return "Critical";
  if (item.currentQuantity <= item.reorderLevel) return "Low";
  return "Normal";
}

function StockBadge({ item }: { item: IItem }) {
  const status = getStockStatus(item);
  if (status === "Critical")
    return <Badge variant="destructive" data-testid={`badge-stock-${item._id}`}>Critical</Badge>;
  if (status === "Low")
    return <Badge className="bg-yellow-500 text-white border-transparent" data-testid={`badge-stock-${item._id}`}>Low</Badge>;
  return <Badge className="bg-green-600 text-white border-transparent" data-testid={`badge-stock-${item._id}`}>Normal</Badge>;
}

export default function InventoryPage() {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [addOpen, setAddOpen] = useState(false);
  const [restockItem, setRestockItem] = useState<IItem | null>(null);

  const { data: itemsData, isLoading } = useQuery<{ success: boolean; data: { items: IItem[]; total: number; page: number; pageSize: number } }>({
    queryKey: ["/api/items"],
  });

  const { data: categoriesData } = useQuery<{ success: boolean; data: string[] }>({
    queryKey: ["/api/items/categories"],
  });

  const items = itemsData?.data?.items || [];
  const categories = categoriesData?.data || [];

  const filtered = items.filter((item) => {
    const matchSearch =
      item.itemName.toLowerCase().includes(search.toLowerCase()) ||
      item.barcode?.toLowerCase().includes(search.toLowerCase());
    const matchCategory = categoryFilter === "all" || item.category === categoryFilter;
    return matchSearch && matchCategory;
  });

  const totalItems = items.length;
  const criticalStock = items.filter((i) => i.currentQuantity <= 0).length;
  const lowStock = items.filter((i) => i.currentQuantity > 0 && i.currentQuantity <= i.reorderLevel).length;
  const totalValue = items.reduce((acc, i) => acc + i.unitPrice * i.currentQuantity, 0);
  const formatCurrency = (v: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(v);

  const addForm = useForm<CreateItemInput>({
    resolver: zodResolver(createItemSchema),
    defaultValues: { itemName: "", category: "", supplierName: "", unitPrice: 0, currentQuantity: 0, reorderLevel: 5 },
  });

  const addMutation = useMutation({
    mutationFn: async (data: CreateItemInput) => {
      const res = await apiRequest("POST", "/api/items", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/items"] });
      queryClient.invalidateQueries({ queryKey: ["/api/items/categories"] });
      setAddOpen(false);
      addForm.reset();
      toast({ title: "Item created successfully" });
    },
    onError: (err: Error) => toast({ title: "Failed to create item", description: err.message, variant: "destructive" }),
  });

  const [adjustType, setAdjustType] = useState<string>("restock");
  const [newPrice, setNewPrice] = useState<number>(0);

  const restockForm = useForm<InventoryLogInput>({
    resolver: zodResolver(inventoryLogSchema),
    defaultValues: { itemId: "", type: "restock", quantity: 0, reason: "" },
  });

  const restockMutation = useMutation({
    mutationFn: async (data: InventoryLogInput) => {
      const res = await apiRequest("POST", "/api/inventory-logs", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/items"] });
      setRestockItem(null);
      restockForm.reset();
      setAdjustType("restock");
      toast({ title: "Inventory updated successfully" });
    },
    onError: (err: Error) => toast({ title: "Failed to update inventory", description: err.message, variant: "destructive" }),
  });

  const priceAdjustMutation = useMutation({
    mutationFn: async ({ id, unitPrice }: { id: string; unitPrice: number }) => {
      const res = await apiRequest("PATCH", `/api/items/${id}`, { unitPrice });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/items"] });
      setRestockItem(null);
      setAdjustType("restock");
      toast({ title: "Price updated successfully" });
    },
    onError: (err: Error) => toast({ title: "Failed to update price", description: err.message, variant: "destructive" }),
  });

  const handleAdjustSubmit = (data: InventoryLogInput) => {
    if (data.type === "deduction" && restockItem) {
      if (Math.abs(data.quantity) > restockItem.currentQuantity) {
        toast({ title: "Cannot deduct more than current quantity (" + restockItem.currentQuantity + ")", variant: "destructive" });
        return;
      }
    }
    if (data.quantity < 0) {
      toast({ title: "Quantity cannot be negative", variant: "destructive" });
      return;
    }
    restockMutation.mutate(data);
  };

  const handlePriceAdjust = () => {
    if (!restockItem) return;
    if (newPrice < 0) {
      toast({ title: "Price cannot be negative", variant: "destructive" });
      return;
    }
    priceAdjustMutation.mutate({ id: restockItem._id, unitPrice: newPrice });
  };

  if (isLoading) {
    return (
      <div className="p-6 space-y-6 overflow-auto h-full">
        <h1 className="text-2xl font-bold">Inventory</h1>
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}><CardContent className="pt-6"><Skeleton className="h-8 w-20" /></CardContent></Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6 overflow-auto h-full">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h1 className="text-2xl font-bold" data-testid="text-inventory-title">Inventory</h1>
        <Button onClick={() => setAddOpen(true)} data-testid="button-add-item">
          <Plus className="mr-1" /> Add Item
        </Button>
      </div>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Items</CardTitle>
            <Package className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent><div className="text-2xl font-bold" data-testid="stat-total-items">{totalItems}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Critical Stock</CardTitle>
            <AlertCircle className="h-4 w-4 text-destructive" />
          </CardHeader>
          <CardContent><div className="text-2xl font-bold text-destructive" data-testid="stat-critical">{criticalStock}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Low Stock</CardTitle>
            <AlertTriangle className="h-4 w-4 text-yellow-500" />
          </CardHeader>
          <CardContent><div className="text-2xl font-bold text-yellow-600" data-testid="stat-low">{lowStock}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Value</CardTitle>
            <Archive className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent><div className="text-2xl font-bold" data-testid="stat-value">{formatCurrency(totalValue)}</div></CardContent>
        </Card>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search items..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="input-search-items"
          />
        </div>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-[180px]" data-testid="select-category-filter">
            <SelectValue placeholder="All Categories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            {categories.map((cat) => (
              <SelectItem key={cat} value={cat}>{cat}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item Name</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead className="text-right">Price</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                    No items found
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((item) => (
                  <TableRow key={item._id} data-testid={`row-item-${item._id}`}>
                    <TableCell className="font-medium">{item.itemName}</TableCell>
                    <TableCell>{item.category}</TableCell>
                    <TableCell className="text-muted-foreground">{item.supplierName || "-"}</TableCell>
                    <TableCell className="text-right">{formatCurrency(item.unitPrice)}</TableCell>
                    <TableCell className="text-right">{item.currentQuantity}</TableCell>
                    <TableCell><StockBadge item={item} /></TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setRestockItem(item);
                          setAdjustType("restock");
                          restockForm.reset({ itemId: item._id, type: "restock", quantity: 0, reason: "" });
                        }}
                        data-testid={`button-restock-${item._id}`}
                      >
                        <RefreshCw className="mr-1 h-3 w-3" /> Adjust
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add New Item</DialogTitle>
            <DialogDescription>Add a new item to your inventory.</DialogDescription>
          </DialogHeader>
          <Form {...addForm}>
            <form onSubmit={addForm.handleSubmit((data) => addMutation.mutate(data))} className="space-y-4">
              <FormField control={addForm.control} name="itemName" render={({ field }) => (
                <FormItem>
                  <FormLabel>Item Name</FormLabel>
                  <FormControl><Input {...field} data-testid="input-item-name" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <div className="grid grid-cols-2 gap-4">
                <FormField control={addForm.control} name="category" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Category</FormLabel>
                    <FormControl><Input {...field} data-testid="input-item-category" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={addForm.control} name="supplierName" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Supplier</FormLabel>
                    <FormControl><Input {...field} data-testid="input-item-supplier" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
              </div>
              <div className="grid grid-cols-3 gap-4">
                <FormField control={addForm.control} name="unitPrice" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Unit Price</FormLabel>
                    <FormControl><Input type="number" step="0.01" {...field} onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)} data-testid="input-item-price" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={addForm.control} name="currentQuantity" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Quantity</FormLabel>
                    <FormControl><Input type="number" {...field} onChange={(e) => field.onChange(parseInt(e.target.value) || 0)} data-testid="input-item-quantity" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
                <FormField control={addForm.control} name="reorderLevel" render={({ field }) => (
                  <FormItem>
                    <FormLabel>Reorder Level</FormLabel>
                    <FormControl><Input type="number" {...field} onChange={(e) => field.onChange(parseInt(e.target.value) || 0)} data-testid="input-item-reorder" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )} />
              </div>
              <Button type="submit" className="w-full" disabled={addMutation.isPending} data-testid="button-submit-item">
                {addMutation.isPending && <Loader2 className="animate-spin mr-1" />}
                Add Item
              </Button>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!restockItem} onOpenChange={(open) => { if (!open) { setRestockItem(null); setAdjustType("restock"); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Adjust Inventory - {restockItem?.itemName}</DialogTitle>
            <DialogDescription>Restock, adjust inventory, or change price. Current quantity: {restockItem?.currentQuantity} | Current price: {restockItem ? formatCurrency(restockItem.unitPrice) : ""}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium leading-none">Adjustment Type</label>
              <Select value={adjustType} onValueChange={(val) => {
                setAdjustType(val);
                if (val !== "price") {
                  restockForm.setValue("type", val as "restock" | "deduction" | "adjustment");
                }
                if (val === "price" && restockItem) {
                  setNewPrice(restockItem.unitPrice);
                }
              }}>
                <SelectTrigger data-testid="select-log-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="restock">Restock</SelectItem>
                  <SelectItem value="deduction">Deduction</SelectItem>
                  <SelectItem value="adjustment">Adjustment</SelectItem>
                  <SelectItem value="price">Adjust Price</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {adjustType === "price" ? (
              <div className="space-y-4">
                <div>
                  <label className="text-sm font-medium leading-none">New Price</label>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    value={newPrice}
                    onChange={(e) => setNewPrice(parseFloat(e.target.value) || 0)}
                    data-testid="input-adjust-price"
                  />
                </div>
                <Button className="w-full" onClick={handlePriceAdjust} disabled={priceAdjustMutation.isPending} data-testid="button-submit-log">
                  {priceAdjustMutation.isPending && <Loader2 className="animate-spin mr-1" />}
                  Update Price
                </Button>
              </div>
            ) : (
              <Form {...restockForm}>
                <form onSubmit={restockForm.handleSubmit(handleAdjustSubmit)} className="space-y-4">
                  <FormField control={restockForm.control} name="quantity" render={({ field }) => (
                    <FormItem>
                      <FormLabel>Quantity</FormLabel>
                      <FormControl><Input type="number" min={0} {...field} onChange={(e) => field.onChange(parseInt(e.target.value) || 0)} data-testid="input-log-quantity" /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                  <FormField control={restockForm.control} name="reason" render={({ field }) => (
                    <FormItem>
                      <FormLabel>Reason</FormLabel>
                      <FormControl><Input {...field} data-testid="input-log-reason" /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )} />
                  <Button type="submit" className="w-full" disabled={restockMutation.isPending} data-testid="button-submit-log">
                    {restockMutation.isPending && <Loader2 className="animate-spin mr-1" />}
                    Submit
                  </Button>
                </form>
              </Form>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

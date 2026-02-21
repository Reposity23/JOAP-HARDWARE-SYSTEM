import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  ShoppingCart,
  CheckCircle,
  Clock,
  Truck,
  DollarSign,
  TrendingUp,
  Users,
  Package,
  AlertTriangle,
  AlertCircle,
  Archive,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { DashboardStats } from "@shared/schema";
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";

const CHART_COLORS = [
  "hsl(217, 91%, 60%)",
  "hsl(173, 58%, 39%)",
  "hsl(43, 74%, 49%)",
  "hsl(0, 84%, 60%)",
  "hsl(197, 37%, 45%)",
  "hsl(27, 87%, 55%)",
];

function StatCard({
  title,
  value,
  icon: Icon,
  description,
  testId,
  onClick,
}: {
  title: string;
  value: string | number;
  icon: any;
  description?: string;
  testId: string;
  onClick?: () => void;
}) {
  return (
    <Card
      className={onClick ? "cursor-pointer hover:shadow-md transition-shadow hover:border-primary/50" : ""}
      onClick={onClick}
      data-testid={`card-${testId}`}
    >
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold" data-testid={testId}>{value}</div>
        {description && (
          <p className="text-xs text-muted-foreground mt-1">{description}</p>
        )}
        {onClick && (
          <p className="text-xs text-primary mt-1">Click to view details</p>
        )}
      </CardContent>
    </Card>
  );
}

function StatsLoading() {
  return (
    <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: 8 }).map((_, i) => (
        <Card key={i}>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-4" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-3 w-32 mt-2" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export default function DashboardPage() {
  const [, navigate] = useLocation();

  const { data: statsData, isLoading: statsLoading } = useQuery<{ success: boolean; data: DashboardStats }>({
    queryKey: ["/api/dashboard/stats"],
  });

  const { data: revenueData } = useQuery<{ success: boolean; data: Array<{ date: string; revenue: number }> }>({
    queryKey: ["/api/dashboard/revenue-chart"],
  });

  const { data: ordersStatusData } = useQuery<{ success: boolean; data: Array<{ status: string; count: number }> }>({
    queryKey: ["/api/dashboard/orders-by-status"],
  });

  const { data: inventoryStatusData } = useQuery<{ success: boolean; data: Array<{ name: string; value: number }> }>({
    queryKey: ["/api/dashboard/inventory-status"],
  });

  const stats = statsData?.data;
  const revenueChart = revenueData?.data || [];
  const ordersChart = ordersStatusData?.data || [];
  const inventoryChart = inventoryStatusData?.data || [];

  const formatCurrency = (value: number) =>
    new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);

  if (statsLoading) {
    return (
      <div className="p-6 space-y-6">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <StatsLoading />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6 overflow-auto h-full">
      <h1 className="text-2xl font-bold" data-testid="text-dashboard-title">Dashboard</h1>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Total Orders Today"
          value={stats?.totalOrdersToday ?? 0}
          icon={ShoppingCart}
          testId="stat-orders-today"
          onClick={() => navigate("/orders")}
        />
        <StatCard
          title="Completed Orders"
          value={stats?.completedOrders ?? 0}
          icon={CheckCircle}
          testId="stat-completed-orders"
          onClick={() => navigate("/orders")}
        />
        <StatCard
          title="Pending Payments"
          value={stats?.pendingPayments ?? 0}
          icon={Clock}
          testId="stat-pending-payments"
          onClick={() => navigate("/billing")}
        />
        <StatCard
          title="Pending Releases"
          value={stats?.pendingReleases ?? 0}
          icon={Truck}
          testId="stat-pending-releases"
          onClick={() => navigate("/orders")}
        />
        <StatCard
          title="Today's Revenue"
          value={formatCurrency(stats?.todayRevenue ?? 0)}
          icon={DollarSign}
          testId="stat-today-revenue"
          onClick={() => navigate("/billing")}
        />
        <StatCard
          title="Total Revenue"
          value={formatCurrency(stats?.totalRevenue ?? 0)}
          icon={TrendingUp}
          testId="stat-total-revenue"
          onClick={() => navigate("/reports")}
        />
        <StatCard
          title="Active Users"
          value={stats?.activeUsers ?? 0}
          icon={Users}
          testId="stat-active-users"
          onClick={() => navigate("/users")}
        />
        <StatCard
          title="Total Items"
          value={stats?.totalItems ?? 0}
          icon={Package}
          testId="stat-total-items"
          onClick={() => navigate("/inventory")}
        />
      </div>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-3">
        <StatCard
          title="Critical Stock"
          value={stats?.criticalStock ?? 0}
          icon={AlertCircle}
          description="Items at or below zero"
          testId="stat-critical-stock"
          onClick={() => navigate("/inventory")}
        />
        <StatCard
          title="Low Stock"
          value={stats?.lowStock ?? 0}
          icon={AlertTriangle}
          description="Items below reorder level"
          testId="stat-low-stock"
          onClick={() => navigate("/inventory")}
        />
        <StatCard
          title="Total Inventory Value"
          value={formatCurrency(stats?.totalInventoryValue ?? 0)}
          icon={Archive}
          testId="stat-inventory-value"
          onClick={() => navigate("/inventory")}
        />
      </div>

      <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Revenue Over Time</CardTitle>
          </CardHeader>
          <CardContent>
            {revenueChart.length > 0 ? (
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={revenueChart}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" fontSize={12} />
                  <YAxis fontSize={12} />
                  <Tooltip />
                  <Line type="monotone" dataKey="revenue" stroke={CHART_COLORS[0]} strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex items-center justify-center h-[300px] text-muted-foreground text-sm">
                No revenue data available
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Orders by Status</CardTitle>
          </CardHeader>
          <CardContent>
            {ordersChart.length > 0 ? (
              <ResponsiveContainer width="100%" height={300}>
                <BarChart data={ordersChart}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="status" fontSize={11} />
                  <YAxis fontSize={12} />
                  <Tooltip />
                  <Bar dataKey="count" fill={CHART_COLORS[0]} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex items-center justify-center h-[300px] text-muted-foreground text-sm">
                No order data available
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Inventory Status</CardTitle>
          </CardHeader>
          <CardContent>
            {inventoryChart.length > 0 ? (
              <ResponsiveContainer width="100%" height={300}>
                <PieChart>
                  <Pie
                    data={inventoryChart}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={100}
                    label={({ name, value }) => `${name}: ${value}`}
                  >
                    {inventoryChart.map((_: any, index: number) => (
                      <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex items-center justify-center h-[300px] text-muted-foreground text-sm">
                No inventory data available
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

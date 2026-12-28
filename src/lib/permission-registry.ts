export type PermissionDefinition = {
  key: string;
  label: string;
  group: string;
  routePrefixes?: readonly string[];
  sidebar?: readonly { to: string; label?: string; icon: string; tone: string; exact?: boolean; superAdminOnly?: boolean }[];
};

/**
 * Single source of truth for employee module permissions.
 * Add every new staff module here; the employee permission UI and route
 * authorization map are generated from this registry. Missing keys deny access.
 */
export const PERMISSION_REGISTRY = [
  { key: "dashboard", label: "Dashboard", group: "Main", sidebar: [{ to: "/admin", icon: "LayoutDashboard", tone: "from-emerald-400 to-cyan-500", exact: true }] },
  { key: "orders", label: "Orders", group: "Sales", routePrefixes: ["/admin/orders", "/admin/order-rate-limit", "/admin/deleted-orders"], sidebar: [{ to: "/admin/orders", icon: "ShoppingBag", tone: "from-blue-400 to-cyan-500" }] },
  { key: "order_import", label: "Import Orders", group: "Sales", routePrefixes: ["/admin/order-import"], sidebar: [{ to: "/admin/order-import", icon: "FileSpreadsheet", tone: "from-teal-400 to-emerald-500" }] },
  { key: "products", label: "Products", group: "Catalog", routePrefixes: ["/admin/products"], sidebar: [{ to: "/admin/products", icon: "Package", tone: "from-amber-400 to-orange-500" }] },
  { key: "offers", label: "Offers", group: "Catalog", routePrefixes: ["/admin/offers"], sidebar: [{ to: "/admin/offers", icon: "Sparkles", tone: "from-orange-400 to-rose-500" }] },
  { key: "categories", label: "Categories", group: "Catalog", routePrefixes: ["/admin/categories"], sidebar: [{ to: "/admin/categories", icon: "FolderTree", tone: "from-fuchsia-400 to-pink-500" }] },
  { key: "customers", label: "Customers", group: "Customers", routePrefixes: ["/admin/customers", "/admin/customer-management", "/admin/customer-feedback"], sidebar: [{ to: "/admin/customers", icon: "Users", tone: "from-sky-400 to-blue-500" }] },
  { key: "banners", label: "Banners", group: "Storefront", routePrefixes: ["/admin/banners"], sidebar: [{ to: "/admin/banners", icon: "ImageIcon", tone: "from-rose-400 to-red-500" }] },
  { key: "coupons", label: "Coupons", group: "Storefront" },
  { key: "landing_pages", label: "Landing Pages", group: "Storefront", routePrefixes: ["/admin/landing-pages", "/admin/landing-seeds", "/admin/landing-template"], sidebar: [{ to: "/admin/landing-pages", icon: "Globe", tone: "from-cyan-400 to-blue-600" }] },
  { key: "employees", label: "Employees", group: "Management", routePrefixes: ["/admin/employees"], sidebar: [{ to: "/admin/employees", icon: "UserCog", tone: "from-green-400 to-emerald-600" }] },
  { key: "order_division", label: "Order Division", group: "Sales", routePrefixes: ["/admin/order-division"], sidebar: [{ to: "/admin/order-division", icon: "GitBranch", tone: "from-emerald-400 to-teal-600" }] },
  { key: "all_api", label: "All APIs", group: "Integrations", routePrefixes: ["/admin/all-api", "/admin/integrations", "/admin/meta-ad-account", "/admin/courier"], sidebar: [{ to: "/admin/all-api", icon: "Layers", tone: "from-indigo-400 to-violet-600" }] },
  { key: "settings", label: "Settings", group: "System", routePrefixes: ["/admin/settings"], sidebar: [{ to: "/admin/settings", icon: "Settings", tone: "from-slate-300 to-slate-500" }, { to: "/admin/ai-auto-call", label: "AI Auto Call System", icon: "PhoneCall", tone: "from-green-400 to-emerald-600", superAdminOnly: true }] },
  { key: "dash_visitors", label: "Dashboard · আজকের ভিজিটর / Processing", group: "Dashboard" },
  { key: "dash_web_orders", label: "Dashboard · Web Orders", group: "Dashboard" },
  { key: "dash_incomplete", label: "Dashboard · Incomplete Orders", group: "Dashboard" },
  { key: "dash_confirmed_sales", label: "Dashboard · Confirmed Sales", group: "Dashboard" },
  { key: "dash_stock_alerts", label: "Dashboard · Stock Alerts", group: "Dashboard" },
  { key: "dash_ads", label: "Dashboard · Ads Results", group: "Dashboard" },
  { key: "dash_top_selling", label: "Dashboard · Top Selling Products", group: "Dashboard" },
  { key: "dash_employee_perf", label: "Dashboard · Employee Confirmation Performance", group: "Dashboard" },
  { key: "dash_stock_control", label: "Dashboard · Stock Control", group: "Dashboard" },
  { key: "dash_hourly", label: "Dashboard · Hourly Real Web Order Activity", group: "Dashboard" },
  { key: "customer_care", label: "Customer Care · অভিযোগ ইনবক্স", group: "Customers", routePrefixes: ["/admin/customer-care"], sidebar: [{ to: "/admin/customer-care", icon: "Headset", tone: "from-emerald-400 to-teal-600" }] },
] as const satisfies readonly PermissionDefinition[];

export const PERMISSION_KEYS = PERMISSION_REGISTRY.map((item) => item.key) as readonly (typeof PERMISSION_REGISTRY)[number]["key"][];
export type PermissionKey = (typeof PERMISSION_REGISTRY)[number]["key"];
export type Permissions = Record<string, boolean>;
export const LEGACY_PERMISSION_KEYS = PERMISSION_KEYS;
export const EMPTY_PERMISSIONS: Permissions = Object.fromEntries(PERMISSION_KEYS.map((key) => [key, false]));
export const ROUTE_PERMISSION_REGISTRY = PERMISSION_REGISTRY.flatMap((item) =>
  (item.routePrefixes ?? []).map((prefix) => ({ prefix, perm: item.key }))
);

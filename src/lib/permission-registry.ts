export type PermissionDefinition = {
  key: string;
  label: string;
  group: string;
  routePrefixes?: readonly string[];
};

/**
 * Single source of truth for employee module permissions.
 * Add every new staff module here; the employee permission UI and route
 * authorization map are generated from this registry. Missing keys deny access.
 */
export const PERMISSION_REGISTRY = [
  { key: "dashboard", label: "Dashboard", group: "Main" },
  { key: "orders", label: "Orders", group: "Sales", routePrefixes: ["/admin/orders", "/admin/order-rate-limit", "/admin/deleted-orders"] },
  { key: "order_import", label: "Import Orders", group: "Sales", routePrefixes: ["/admin/order-import"] },
  { key: "products", label: "Products", group: "Catalog", routePrefixes: ["/admin/products"] },
  { key: "offers", label: "Offers", group: "Catalog", routePrefixes: ["/admin/offers"] },
  { key: "categories", label: "Categories", group: "Catalog", routePrefixes: ["/admin/categories"] },
  { key: "customers", label: "Customers", group: "Customers", routePrefixes: ["/admin/customers", "/admin/customer-management", "/admin/customer-feedback"] },
  { key: "banners", label: "Banners", group: "Storefront", routePrefixes: ["/admin/banners"] },
  { key: "coupons", label: "Coupons", group: "Storefront" },
  { key: "landing_pages", label: "Landing Pages", group: "Storefront", routePrefixes: ["/admin/landing-pages", "/admin/landing-seeds", "/admin/landing-template"] },
  { key: "employees", label: "Employees", group: "Management", routePrefixes: ["/admin/employees"] },
  { key: "order_division", label: "Order Division", group: "Sales", routePrefixes: ["/admin/order-division"] },
  { key: "all_api", label: "All APIs", group: "Integrations", routePrefixes: ["/admin/all-api", "/admin/integrations", "/admin/meta-ad-account", "/admin/courier"] },
  { key: "settings", label: "Settings", group: "System", routePrefixes: ["/admin/settings"] },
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
  { key: "customer_care", label: "Customer Care · অভিযোগ ইনবক্স", group: "Customers", routePrefixes: ["/admin/customer-care"] },
] as const satisfies readonly PermissionDefinition[];

export const PERMISSION_KEYS = PERMISSION_REGISTRY.map((item) => item.key) as readonly (typeof PERMISSION_REGISTRY)[number]["key"][];
export type PermissionKey = (typeof PERMISSION_REGISTRY)[number]["key"];
export type Permissions = Record<string, boolean>;
export const LEGACY_PERMISSION_KEYS = PERMISSION_KEYS;
export const EMPTY_PERMISSIONS: Permissions = Object.fromEntries(PERMISSION_KEYS.map((key) => [key, false]));
export const ROUTE_PERMISSION_REGISTRY = PERMISSION_REGISTRY.flatMap((item) =>
  (item.routePrefixes ?? []).map((prefix) => ({ prefix, perm: item.key }))
);

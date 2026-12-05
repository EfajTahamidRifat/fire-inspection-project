import {
  BarChart3,
  Building2,
  ClipboardCheck,
  FileText,
  History,
  ListChecks,
  LogOut,
  Settings,
  Tags,
  UserCircle,
  Users,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../auth";
import { useBranding } from "../branding";
import { useOnline } from "../hooks";
import { clearAll } from "../offline/db";
import { pendingCount } from "../offline/sync";
import { cx } from "./ui";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  show: (can: (p: string) => boolean, role: string) => boolean;
}

const NAV: NavItem[] = [
  { to: "/dashboard", label: "Dashboard", icon: BarChart3, show: (can) => can("dashboard.view") },
  { to: "/jobs", label: "My jobs", icon: ListChecks, show: (_c, role) => role === "technician" },
  { to: "/inspections", label: "Inspections", icon: ClipboardCheck, show: (can) => can("inspection.view_all") },
  { to: "/quotes", label: "Quotes", icon: FileText, show: (can) => can("quote.view") },
  { to: "/portal", label: "My quotes", icon: FileText, show: (can) => can("quote.view_own") },
  { to: "/customers", label: "Customers", icon: Building2, show: (can, role) => can("customer.view") && role !== "technician" },
  { to: "/prices", label: "Price list", icon: Tags, show: (can, role) => can("price.view") && role !== "technician" },
  { to: "/users", label: "Team", icon: Users, show: (can) => can("user.manage") },
  { to: "/settings", label: "Settings", icon: Settings, show: (can) => can("settings.manage") },
  { to: "/audit", label: "Audit log", icon: History, show: (can) => can("audit.view") },
];

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  office: "Office",
  technician: "Technician",
  viewer: "Viewer",
  customer: "Customer",
  platform_admin: "Support",
};

export default function Layout() {
  const { user, can, logout: endSession } = useAuth();
  // On shared phones, logging out wipes this person's offline copy — but never silently
  // throws away work that hasn't reached the server yet.
  const logout = async () => {
    const p = await pendingCount().catch(() => ({ changes: 0, media: 0 }));
    if ((p.changes || p.media) && !confirm(`${p.changes + p.media} item(s) haven't uploaded yet and will be lost if you log out. Log out anyway?`)) return;
    await clearAll().catch(() => {});
    await endSession();
  };
  const { branding } = useBranding();
  const online = useOnline();
  if (!user) return null;
  const items = NAV.filter((n) => n.show(can, user.role));

  const link = (n: NavItem, compact = false) => (
    <NavLink
      key={n.to}
      to={n.to}
      className={({ isActive }) =>
        cx(
          compact
            ? "flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]"
            : "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium",
          isActive ? (compact ? "text-brand" : "bg-brand/10 text-brand") : "text-gray-600 hover:bg-gray-100",
        )
      }
    >
      <n.icon className={compact ? "h-5 w-5" : "h-4 w-4"} />
      {n.label}
    </NavLink>
  );

  return (
    <div className="min-h-screen md:flex">
      {/* desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-gray-200 bg-white md:flex">
        <div className="flex items-center gap-2 border-b px-4 py-4">
          {branding.logo_url ? (
            <img src={branding.logo_url} alt="" className="h-8 max-w-[140px] object-contain" />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-sm font-bold text-white">
              {branding.company_name.slice(0, 1)}
            </div>
          )}
          <span className="truncate text-sm font-semibold">{branding.company_name}</span>
        </div>
        <nav className="flex-1 space-y-1 p-3">{items.map((n) => link(n))}</nav>
        <div className="border-t p-3">
          <NavLink to="/account" className={({ isActive }) => cx("mb-1 block rounded-lg px-3 py-2 text-sm", isActive ? "bg-brand/10" : "hover:bg-gray-100")}>
            <div className="truncate font-medium">{user.name}</div>
            <div className="text-xs text-gray-500">{ROLE_LABEL[user.role]} · My account</div>
          </NavLink>
          <button
            onClick={logout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-gray-600 hover:bg-gray-100"
          >
            <LogOut className="h-4 w-4" /> Log out
          </button>
        </div>
      </aside>

      {/* mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-white/95 px-4 py-3 backdrop-blur md:hidden">
        <span className="truncate font-semibold">{branding.company_name}</span>
        <span className="flex items-center gap-1">
          <NavLink to="/account" className="rounded-md p-1.5 text-gray-500" aria-label="My account">
            <UserCircle className="h-5 w-5" />
          </NavLink>
          <button onClick={logout} className="rounded-md p-1.5 text-gray-500" aria-label="Log out">
            <LogOut className="h-5 w-5" />
          </button>
        </span>
      </header>

      <main className="min-w-0 flex-1 px-4 pt-4 pb-24 sm:px-6 md:pb-10 md:pt-8 lg:px-10">
        {!online && (
          <div className="mb-4 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <WifiOff className="h-4 w-4" /> You're offline. Work is saved on this device and syncs when you're back online.
          </div>
        )}
        <Outlet />
      </main>

      {/* mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {items.slice(0, 5).map((n) => link(n, true))}
      </nav>
    </div>
  );
}

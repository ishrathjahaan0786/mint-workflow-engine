import { useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  CheckSquare,
  GitFork,
  LayoutGrid,
  LogOut,
  Menu,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { MintLogo } from "../components/MintLogo";
import { useAuth } from "../hooks/useAuth";
import { shortId } from "../utils/format";

const NAV_ITEMS = [
  { to: "/", label: "Overview", Icon: LayoutGrid, end: true },
  { to: "/workflows", label: "Workflows", Icon: GitFork, end: false },
  { to: "/ai-studio", label: "AI Studio", Icon: Sparkles, end: false },
  { to: "/executions", label: "Executions", Icon: Activity, end: false },
  { to: "/tasks", label: "Tasks", Icon: CheckSquare, end: false },
  { to: "/settings", label: "Settings", Icon: Settings, end: false },
];

function getBreadcrumb(pathname: string): { section: string; detail?: string } {
  if (pathname === "/") return { section: "Overview" };
  if (pathname.startsWith("/workflows/") && pathname.endsWith("/builder")) {
    return { section: "Workflows", detail: "Visual builder" };
  }
  if (pathname.startsWith("/workflows")) return { section: "Workflows" };
  if (pathname.startsWith("/ai-studio")) return { section: "AI Studio" };
  if (pathname.startsWith("/executions/")) {
    return { section: "Executions", detail: "Execution detail" };
  }
  if (pathname.startsWith("/executions")) return { section: "Executions" };
  if (pathname.startsWith("/tasks")) return { section: "Tasks" };
  if (pathname.startsWith("/settings")) return { section: "Settings" };
  return { section: "Overview" };
}

export function AppShell() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const breadcrumb = getBreadcrumb(location.pathname);
  const isBuilder = location.pathname.endsWith("/builder");

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#102B25] text-white">
      {/* Brand */}
      <div className="px-5 pt-5 pb-4 flex items-center justify-between border-b border-[#1E443B]">
        <NavLink
          to="/"
          onClick={() => setMobileMenuOpen(false)}
          className="focus-visible:outline-[#70DDB0]"
        >
          <MintLogo variant="light" />
        </NavLink>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation"
          className="lg:hidden text-[#A3BDB4] hover:text-white p-1"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Tenant context */}
      <div className="px-5 py-3.5 border-b border-[#1E443B]">
        <p className="text-[11px] font-medium text-[#8EB0A5]">Workspace tenant</p>
        <p className="font-mono text-xs text-[#E4EFEA] mt-0.5 tabular-nums truncate">
          {user ? shortId(user.tenant_id) : "—"}
        </p>
      </div>

      {/* Primary navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main">
        {NAV_ITEMS.map(({ to, label, Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={() => setMobileMenuOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? "bg-[#194238] text-[#70DDB0]"
                  : "text-[#B8CCC5] hover:text-white hover:bg-[#163830]"
              }`
            }
          >
            <Icon className="w-4 h-4 shrink-0" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      {/* User profile & logout */}
      <div className="p-4 border-t border-[#1E443B]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-medium text-white truncate">
              {user?.name ?? "Account"}
            </p>
            <p className="text-xs text-[#8EB0A5] truncate">
              {user?.email} · {user?.role}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            title="Sign out"
            aria-label="Sign out"
            className="p-2 rounded-lg text-[#B8CCC5] hover:text-white hover:bg-[#194238] transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F7F8F4] text-[#15241F]">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-[248px] max-w-[80vw] h-full shadow-2xl">
            {sidebarContent}
          </div>
          <button
            type="button"
            aria-label="Close navigation overlay"
            className="flex-1 bg-[#102B25]/50"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main content area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {!isBuilder && (
          <header className="sticky top-0 z-20 h-14 bg-white/95 backdrop-blur border-b border-[#E2E6E1] px-4 lg:px-8 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation"
                className="lg:hidden p-2 -ml-2 rounded-lg text-[#153D32] hover:bg-[#F7F8F4]"
              >
                <Menu className="w-5 h-5" />
              </button>
              <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-[#5F6D67] whitespace-nowrap">MINT</span>
                <span className="text-[#CBD3CC]" aria-hidden="true">
                  /
                </span>
                <span
                  className={`truncate whitespace-nowrap ${
                    breadcrumb.detail
                      ? "text-[#5F6D67]"
                      : "text-[#15241F] font-semibold"
                  }`}
                >
                  {breadcrumb.section}
                </span>
                {breadcrumb.detail && (
                  <>
                    <span className="text-[#CBD3CC]" aria-hidden="true">
                      /
                    </span>
                    <span className="text-[#15241F] font-semibold truncate whitespace-nowrap">
                      {breadcrumb.detail}
                    </span>
                  </>
                )}
              </nav>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden sm:inline text-xs text-[#5F6D67] whitespace-nowrap">
                {user?.name}
              </span>
              <button
                type="button"
                onClick={() => navigate("/workflows?create=1")}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#153D32] hover:bg-[#1B4B3E] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                New Workflow
              </button>
            </div>
          </header>
        )}

        <main className={isBuilder ? "flex-1 flex flex-col min-h-0" : "flex-1 p-5 lg:p-8 max-w-[1280px] w-full mx-auto"}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}

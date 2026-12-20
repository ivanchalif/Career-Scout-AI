import { useState } from "react";
import { useUser, useClerk } from "@clerk/react";
import { Link, useLocation } from "wouter";
import { LayoutDashboard, User, LogOut, Radar, Mail, BarChart2, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ThemeToggle, useTheme } from "@/lib/theme";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const navItems = [
  { href: "/dashboard", icon: LayoutDashboard, label: "Dashboard" },
  { href: "/inbox", icon: Mail, label: "Email" },
  { href: "/filtered", icon: EyeOff, label: "Filtered" },
  { href: "/metrics", icon: BarChart2, label: "Metrics" },
  { href: "/profile", icon: User, label: "Profile" },
];

function getInitialCollapsed(): boolean {
  try {
    return localStorage.getItem("sidebar-collapsed") === "true";
  } catch {
    return false;
  }
}

export default function Layout({ children }: { children: React.ReactNode }) {
  const { user } = useUser();
  const { signOut } = useClerk();
  const [location] = useLocation();
  const [collapsed, setCollapsed] = useState(getInitialCollapsed);
  const { theme } = useTheme();

  const initials = user
    ? `${user.firstName?.charAt(0) ?? ""}${user.lastName?.charAt(0) ?? ""}`.toUpperCase() || user.emailAddresses[0]?.emailAddress?.charAt(0)?.toUpperCase() || "U"
    : "U";

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem("sidebar-collapsed", String(next)); } catch {}
      return next;
    });
  }

  return (
    <TooltipProvider>
      <div className="flex min-h-screen bg-background" data-testid="app-layout">
        {/* Sidebar — desktop only */}
        <aside
          className={`hidden md:relative md:flex flex-col border-r border-border bg-sidebar shrink-0 transition-[width] duration-200 ease-in-out ${collapsed ? "w-16" : "w-60"}`}
        >
          {/* Logo — click to expand/collapse */}
          <div className="flex items-center border-b border-sidebar-border h-[60px] shrink-0">
            <Tooltip delayDuration={0}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  aria-expanded={!collapsed}
                  data-testid="sidebar-toggle"
                  className={`flex items-center gap-3 h-full transition-colors hover:opacity-80 ${collapsed ? "justify-center w-full" : "pl-4 flex-1 min-w-0"}`}
                >
                  <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-indigo-600/20 shrink-0">
                    <Radar className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                  </div>
                  {!collapsed && (
                    <span className="font-semibold text-foreground tracking-tight whitespace-nowrap overflow-hidden">
                      Career Scout
                    </span>
                  )}
                </button>
              </TooltipTrigger>
              {collapsed && (
                <TooltipContent side="right">Expand sidebar</TooltipContent>
              )}
            </Tooltip>
          </div>

          {/* Account info */}
          <div className={`flex items-center gap-3 px-4 py-3 border-b border-sidebar-border overflow-hidden ${collapsed ? "justify-center px-2" : ""}`}>
            <Avatar className="w-8 h-8 shrink-0">
              <AvatarImage src={user?.imageUrl} />
              <AvatarFallback className="bg-indigo-700 text-white text-xs">
                {initials}
              </AvatarFallback>
            </Avatar>
            {!collapsed && (
              <div className="flex flex-col min-w-0">
                <span className="text-sm font-medium text-foreground truncate max-w-[140px]">
                  {user?.firstName && user?.lastName
                    ? `${user.firstName} ${user.lastName}`
                    : user?.firstName || user?.emailAddresses[0]?.emailAddress?.split("@")[0]}
                </span>
                <span className="text-xs text-muted-foreground truncate max-w-[140px]">
                  {user?.emailAddresses[0]?.emailAddress}
                </span>
              </div>
            )}
          </div>

          {/* Navigation */}
          <nav className="flex flex-col gap-1 p-2 flex-1">
            {navItems.map(({ href, icon: Icon, label }) => {
              const active = location.startsWith(href);
              return (
                <Tooltip key={href} delayDuration={0}>
                  <TooltipTrigger asChild>
                    <Link href={href}
                        aria-current={active ? "page" : undefined}
                        aria-label={label}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-lg cursor-pointer transition-colors ${
                          active
                            ? "bg-sidebar-accent text-foreground shadow-[inset_2px_0_0_hsl(var(--primary))]"
                            : "text-sidebar-foreground/75 hover:text-sidebar-foreground hover:bg-sidebar-accent/50"
                        } ${collapsed ? "justify-center px-2" : ""}`}
                        data-testid={`nav-${label.toLowerCase()}`}
                      >
                        <Icon className="w-5 h-5 shrink-0" />
                        {!collapsed && (
                          <span className="text-sm font-medium whitespace-nowrap">{label}</span>
                        )}
                    </Link>
                  </TooltipTrigger>
                  {collapsed && (
                    <TooltipContent side="right">{label}</TooltipContent>
                  )}
                </Tooltip>
              );
            })}
          </nav>

          {/* Theme toggle & Sign out */}
          <div className="p-2 border-t border-sidebar-border flex flex-col gap-1">
            <Tooltip delayDuration={0}>
              <TooltipTrigger asChild>
                <div>
                  <ThemeToggle
                    compact={collapsed}
                    className={collapsed ? "w-full justify-center px-2" : ""}
                    testId="sidebar-theme-toggle"
                  />
                </div>
              </TooltipTrigger>
              {collapsed && (
                <TooltipContent side="right">
                  {theme === "dark" ? "Light mode" : "Dark mode"}
                </TooltipContent>
              )}
            </Tooltip>
            <Tooltip delayDuration={0}>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  aria-label="Sign out"
                  className={`w-full flex items-center gap-3 justify-start px-3 py-2.5 h-auto text-muted-foreground hover:text-destructive hover:bg-destructive/10 ${collapsed ? "justify-center px-2" : ""}`}
                  onClick={() => signOut({ redirectUrl: "/" })}
                  data-testid="sign-out-button"
                >
                  <LogOut className="w-5 h-5 shrink-0" />
                  {!collapsed && (
                    <span className="text-sm font-medium">Sign out</span>
                  )}
                </Button>
              </TooltipTrigger>
              {collapsed && (
                <TooltipContent side="right">Sign out</TooltipContent>
              )}
            </Tooltip>
          </div>
        </aside>

        {/* Main content */}
        <main className="flex-1 min-w-0 overflow-auto pb-16 md:pb-0">
          {/* Mobile top header with brand + theme toggle */}
          <div className="md:hidden sticky top-0 z-40 flex items-center justify-between px-4 h-12 bg-sidebar/95 backdrop-blur border-b border-sidebar-border">
            <div className="flex items-center gap-2">
              <div className="flex items-center justify-center w-7 h-7 rounded-md bg-indigo-600/20">
                <Radar className="w-4 h-4 text-indigo-500 dark:text-indigo-400" />
              </div>
              <span className="text-sm font-semibold text-foreground tracking-tight">Career Scout</span>
            </div>
            <ThemeToggle compact testId="mobile-theme-toggle" />
          </div>
          {children}
        </main>

        {/* Mobile bottom nav */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-sidebar border-t border-sidebar-border" data-testid="mobile-bottom-nav">
          <div className="grid grid-cols-6 items-center px-1 py-1.5">
            {navItems.map(({ href, icon: Icon, label }) => {
              const active = location.startsWith(href);
              return (
                <Link key={href} href={href} aria-label={label} aria-current={active ? "page" : undefined}
                  className={`flex min-w-0 flex-col items-center gap-0.5 px-0.5 py-1.5 rounded-lg transition-colors ${active ? "bg-sidebar-accent text-foreground" : "text-sidebar-foreground hover:text-foreground"}`}>
                    <Icon className="w-5 h-5" />
                    <span className="text-[10px] font-medium truncate max-w-full">{label}</span>
                </Link>
              );
            })}
            <button
              type="button"
              aria-label="Sign out"
              onClick={() => signOut({ redirectUrl: "/" })}
              className="flex min-w-0 flex-col items-center gap-0.5 px-0.5 py-1.5 rounded-lg text-muted-foreground hover:text-destructive transition-colors"
              data-testid="mobile-sign-out"
            >
              <LogOut className="w-5 h-5" />
              <span className="text-[10px] font-medium">Sign out</span>
            </button>
          </div>
        </nav>
      </div>
    </TooltipProvider>
  );
}

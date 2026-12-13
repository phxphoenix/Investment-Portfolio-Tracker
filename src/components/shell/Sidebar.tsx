"use client";

import {
  ArrowLeftRight,
  Briefcase,
  FileSpreadsheet,
  LayoutDashboard,
  ShieldAlert,
  ShieldCheck,
  Tags,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui/cn";

export interface NavItem {
  href: string;
  label: string;
  matchPrefixes?: string[];
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  adminOnly?: boolean;
}

export const PRIMARY_NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Dashboard",
    matchPrefixes: ["/dashboard"],
    icon: LayoutDashboard,
  },
  {
    href: "/holdings",
    label: "Holdings",
    icon: Briefcase,
  },
  {
    href: "/ledger",
    label: "Transaction Ledger",
    icon: ArrowLeftRight,
  },
  {
    href: "/import-export",
    label: "Import / Export",
    icon: FileSpreadsheet,
  },
  {
    href: "/instruments",
    label: "Instruments & Tags",
    icon: Tags,
  },
  {
    href: "/settings/security",
    label: "Security & Access",
    matchPrefixes: ["/settings"],
    icon: ShieldCheck,
  },
  {
    href: "/admin",
    label: "Admin Console",
    icon: ShieldAlert,
    adminOnly: true,
  },
];

export function isNavActive(pathname: string, item: NavItem): boolean {
  if (item.href === "/") {
    return pathname === "/" || pathname.startsWith("/dashboard");
  }
  if (pathname === item.href || pathname.startsWith(`${item.href}/`)) {
    return true;
  }
  return (
    item.matchPrefixes?.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    ) ?? false
  );
}

export function Sidebar({ userRole = "USER" }: { userRole?: "USER" | "ADMIN" }) {
  const pathname = usePathname() ?? "/";
  const visibleItems = PRIMARY_NAV_ITEMS.filter(
    (item) => !item.adminOnly || userRole === "ADMIN"
  );

  return (
    <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:border-r lg:border-border-subtle lg:bg-surface lg:px-3 lg:py-4">
      <div className="mb-2 flex items-center gap-2 border-b border-border-subtle px-2.5 pb-3.5 text-[0.9375rem] font-bold tracking-[-0.015em] text-text">
        <span
          aria-hidden="true"
          className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-primary bg-primary-tint text-primary"
        >
          <TrendingUp className="h-4 w-4" strokeWidth={1.75} />
        </span>
        <span>Portfolio Ledger</span>
      </div>

      <nav aria-label="Primary navigation" className="flex flex-1 flex-col gap-1">
        {visibleItems.map((item) => {
          const active = isNavActive(pathname, item);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center gap-2.5 rounded-sm border-l-[3px] px-2.5 py-2 text-sm font-semibold no-underline transition-colors",
                active
                  ? "border-l-primary bg-primary-tint text-primary"
                  : "border-l-transparent text-text-muted hover:bg-surface-muted hover:text-text"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}

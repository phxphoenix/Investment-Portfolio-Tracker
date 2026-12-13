"use client";

import {
  ArrowLeftRight,
  Briefcase,
  FileSpreadsheet,
  LayoutDashboard,
  Tags,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isNavActive, type NavItem } from "@/components/shell/Sidebar";
import { cn } from "@/components/ui/cn";

const MOBILE_NAV_ITEMS: NavItem[] = [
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
    label: "Ledger",
    icon: ArrowLeftRight,
  },
  {
    href: "/import-export",
    label: "Import",
    icon: FileSpreadsheet,
  },
  {
    href: "/instruments",
    label: "Assets",
    icon: Tags,
  },
];

export function BottomNav() {
  const pathname = usePathname() ?? "/";

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-border bg-surface px-1 pt-1 lg:hidden"
      style={{ paddingBottom: "calc(0.25rem + env(safe-area-inset-bottom, 0px))" }}
    >
      {MOBILE_NAV_ITEMS.map((item) => {
        const active = isNavActive(pathname, item);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-sm px-1 text-[0.6875rem] font-semibold no-underline transition-colors",
              active ? "text-primary" : "text-text-muted hover:text-text"
            )}
          >
            <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

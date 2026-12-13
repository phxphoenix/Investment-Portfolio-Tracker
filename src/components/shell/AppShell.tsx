import React from "react";
import { BottomNav } from "@/components/shell/BottomNav";
import { Sidebar } from "@/components/shell/Sidebar";
import { type ShellUserSummary, TopBar } from "@/components/shell/TopBar";

export interface AppShellProps {
  user?: ShellUserSummary | null;
  children: React.ReactNode;
}

export function AppShell({ user, children }: AppShellProps) {
  return (
    <div className="grid min-h-dvh grid-cols-1 bg-bg text-text lg:grid-cols-[15rem_minmax(0,1fr)]">
      <Sidebar userRole={user?.role ?? "USER"} />
      <div className="flex min-w-0 flex-col">
        <TopBar user={user} />
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[80rem] min-w-0 flex-1 px-4 pt-4 pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] lg:px-6 lg:pt-5 lg:pb-8 focus:outline-none"
        >
          {children}
        </main>
      </div>
      <BottomNav />
    </div>
  );
}

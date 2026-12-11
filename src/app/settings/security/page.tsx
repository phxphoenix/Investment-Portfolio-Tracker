import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { SecuritySettingsView } from "@/features/auth/components/SecuritySettingsView";
import { getOptionalSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Security & Preferences",
};

export default async function SecuritySettingsPage() {
  const session = await getOptionalSession().catch(() => null);
  if (!session) {
    redirect("/login");
  }

  return (
    <AppShell
      user={{
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        role: session.user.role,
        baseCurrency: session.user.baseCurrency,
      }}
    >
      <SecuritySettingsView
        initialBaseCurrency={session.user.baseCurrency}
        userEmail={session.user.email}
        userRole={session.user.role}
      />
    </AppShell>
  );
}

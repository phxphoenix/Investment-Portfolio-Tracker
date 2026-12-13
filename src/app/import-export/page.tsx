import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { ImportExportView } from "@/features/import-export/components/ImportExportView";
import { listAccounts } from "@/features/ledger/server/repository";
import { getOptionalSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Import & Export",
};

export default async function ImportExportPage() {
  const session = await getOptionalSession().catch(() => null);
  if (!session) {
    redirect("/login");
  }

  const accounts = await listAccounts(session.user.id).catch(() => []);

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
      <ImportExportView
        initialAccounts={accounts}
        baseCurrency={session.user.baseCurrency}
      />
    </AppShell>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui";
import { AdminConsoleClient } from "@/features/admin/components/AdminConsoleClient";
import { getOptionalSession } from "@/lib/auth-guards";
import { isFeatureEnabled } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const session = await getOptionalSession().catch(() => null);
  if (!session) {
    redirect("/login");
  }

  if (session.user.status === "SUSPENDED") {
    redirect("/login");
  }

  if (!isFeatureEnabled("ADMIN_CONSOLE_ENABLED")) {
    return (
      <AppShell user={session.user}>
        <Card>
          <CardHeader>
            <CardTitle>503 — Admin Console Temporarily Disabled</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-text-muted">
            <p className="m-0">
              Administrative governance endpoints are currently disabled by
              runtime configuration.
            </p>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center rounded-sm border border-primary bg-primary px-4 py-2 font-semibold text-primary-fg no-underline"
            >
              Return to Portfolio Dashboard
            </Link>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  if (session.user.role !== "ADMIN") {
    return (
      <AppShell user={session.user}>
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-bg p-5 text-danger"
        >
          <h1 className="m-0 mb-2 text-xl font-bold">
            403 Forbidden — Administrator Access Required
          </h1>
          <p className="m-0 mb-4 text-sm">
            Your account does not have the ADMIN role required to access
            platform governance controls.
          </p>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-sm border border-primary bg-primary px-4 py-2 text-sm font-semibold text-primary-fg no-underline"
          >
            Return to Portfolio Dashboard
          </Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell user={session.user}>
      <AdminConsoleClient currentAdminId={session.user.id} />
    </AppShell>
  );
}

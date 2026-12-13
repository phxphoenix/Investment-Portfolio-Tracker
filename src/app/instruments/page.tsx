import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { withTenantTransaction } from "@/db/client";
import { InstrumentTaxonomyView } from "@/features/taxonomy/components/InstrumentTaxonomyView";
import {
  listEffectiveInstruments,
  listUserTags,
} from "@/features/taxonomy/server/repository";
import { getOptionalSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Instruments & Custom Tags",
};

export default async function InstrumentsPage() {
  const session = await getOptionalSession().catch(() => null);
  if (!session) {
    redirect("/login");
  }

  let initialInstruments: Awaited<
    ReturnType<typeof listEffectiveInstruments>
  > = [];
  let initialTags: Awaited<ReturnType<typeof listUserTags>> = [];
  let initialError: string | null = null;

  try {
    const [instrumentsData, tagsData] = await withTenantTransaction(
      session.user.id,
      async (db) => {
        const items = await listEffectiveInstruments(db, session.user.id, {
          q: undefined,
          overriddenOnly: false,
          limit: 100,
        });
        const tags = await listUserTags(db, session.user.id);
        return [items, tags] as const;
      }
    );
    initialInstruments = instrumentsData;
    initialTags = tagsData;
  } catch {
    initialError =
      "Could not load the Global Instrument Dictionary. Try reloading.";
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
      <InstrumentTaxonomyView
        initialInstruments={initialInstruments}
        initialTags={initialTags}
        initialError={initialError}
      />
    </AppShell>
  );
}

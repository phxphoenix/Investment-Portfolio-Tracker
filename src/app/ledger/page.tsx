import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { withTenantTransaction } from "@/db/client";
import type {
  AccountDto,
  TransactionDto,
} from "@/features/ledger/contracts";
import {
  listAccounts,
  listTransactions,
} from "@/features/ledger/server/repository";
import { listEffectiveInstruments } from "@/features/taxonomy/server/repository";
import { TransactionLedgerView } from "@/features/transactions-ui/components/TransactionLedgerView";
import type { InstrumentOption } from "@/features/transactions-ui/types";
import { getOptionalSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Transaction Ledger",
};

export default async function LedgerPage() {
  const session = await getOptionalSession().catch(() => null);
  if (!session) {
    redirect("/login");
  }

  let initialTransactions: TransactionDto[] = [];
  let initialNextCursor: string | null = null;
  let initialHasMore = false;
  let accounts: AccountDto[] = [];
  let instruments: InstrumentOption[] = [];
  let initialError: string | null = null;

  try {
    const [accountsData, txPage, instrumentsData] = await Promise.all([
      listAccounts(session.user.id),
      listTransactions(session.user.id, { limit: 50 }),
      withTenantTransaction(session.user.id, (db) =>
        listEffectiveInstruments(db, session.user.id, {
          q: undefined,
          overriddenOnly: false,
          limit: 200,
        })
      ),
    ]);

    accounts = accountsData;
    initialTransactions = txPage.items;
    initialNextCursor = txPage.nextCursor;
    initialHasMore = txPage.hasMore;
    instruments = instrumentsData.map((inst) => ({
      id: inst.id,
      ticker: inst.ticker,
      isin: inst.isin,
      mic: inst.mic,
      name: inst.displayName,
      currency: inst.currency,
    }));
  } catch {
    initialError =
      "Could not load your transaction ledger. Try reloading or retrying below.";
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
      <TransactionLedgerView
        initialTransactions={initialTransactions}
        initialNextCursor={initialNextCursor}
        initialHasMore={initialHasMore}
        accounts={accounts}
        instruments={instruments}
        baseCurrency={session.user.baseCurrency}
        initialError={initialError}
      />
    </AppShell>
  );
}

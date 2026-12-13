import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthAccessView } from "@/features/auth/components/AuthAccessView";
import { getOptionalSession } from "@/lib/auth-guards";
import { isInviteOnlyEnabled } from "@/lib/env";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Register",
};

export default async function RegisterPage() {
  const session = await getOptionalSession().catch(() => null);
  if (session) {
    redirect("/");
  }

  return (
    <AuthAccessView
      initialMode="register"
      inviteOnly={isInviteOnlyEnabled()}
    />
  );
}

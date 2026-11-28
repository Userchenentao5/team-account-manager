import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { db } from "@/db";
import { isAdminSession } from "@/lib/admin-session";
import { previewRenewal, type RenewalResult } from "@/lib/renewals/confirmation";
import { RenewalConfirmationForm } from "@/components/renewals/confirmation-form";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "邮件续费确认", referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function RenewalConfirmationPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const params = await searchParams;
  const token = typeof params.token === "string" && /^[a-f0-9]{64}$/.test(params.token) ? params.token : "";
  const access = await isAdminSession() ? "admin" : "link";
  let result: RenewalResult;
  try { result = previewRenewal(db, token, undefined, access); }
  catch { result = { status: "error" }; }
  if (result.status === "unauthorized") {
    redirect(`/login?returnTo=${encodeURIComponent(`/renewal-confirmation?token=${token}`)}`);
  }
  return <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center px-4 py-10 sm:px-6">
    <RenewalConfirmationForm token={token} initial={result} />
  </main>;
}

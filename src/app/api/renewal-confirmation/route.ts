import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { getRenewalBaseUrl } from "@/db/settings";
import { normalizeRenewalBaseUrl } from "@/lib/renewal-links";
import { isAdminSession } from "@/lib/admin-session";
import { confirmRenewal, previewRenewal } from "@/lib/renewals/confirmation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const privateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const respond = (data: unknown, status = 200) => Response.json(data, { status, headers: privateHeaders });
const inputSchema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/), proof: z.string().regex(/^[a-f0-9]{64}$/),
  receivedAmount: z.string().max(100).optional(), acceptDifference: z.boolean().optional() }).strict();

export async function GET(request: Request) {
  const access = await isAdminSession() ? "admin" : "link";
  try {
    const result = previewRenewal(db, new URL(request.url).searchParams.get("token") ?? "", undefined, access);
    return respond(result, result.status === "unauthorized" ? 401 : 200);
  }
  catch { return respond({ status: "error" }, 503); }
}

export async function POST(request: Request) {
  const access = await isAdminSession() ? "admin" : "link";
  // request.url may carry the container origin behind a TLS reverse proxy.
  const trustedOrigin = normalizeRenewalBaseUrl(getRenewalBaseUrl(db));
  if (!trustedOrigin || request.headers.get("origin") !== trustedOrigin || request.headers.get("sec-fetch-site") === "cross-site") {
    return respond({ status: "forbidden" }, 403);
  }
  if (Number(request.headers.get("content-length")) > 4096) return respond({ status: "invalid" }, 413);
  let input;
  try {
    const body = await request.text();
    if (body.length > 4096) return respond({ status: "invalid" }, 413);
    input = inputSchema.safeParse(JSON.parse(body));
  } catch { return respond({ status: "invalid" }, 400); }
  if (!input.success) return respond({ status: "invalid" }, 400);
  const result = await confirmRenewal(db, input.data, undefined, access);
  if (result.status === "completed") {
    // The database receipt is already committed; a cache failure must not disguise success.
    try {
      for (const path of ["/", "/spaces", `/spaces/${result.spaceId}`, "/renewal-risks"]) revalidatePath(path);
    } catch { console.error("Renewal confirmation committed; cache invalidation failed."); }
  }
  return respond(result, result.status === "unauthorized" ? 401 : result.status === "error" ? 503 : 200);
}

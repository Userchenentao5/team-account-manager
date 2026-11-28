"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { setRenewalBaseUrl } from "@/db/settings";
import { isAdminSession } from "@/lib/admin-session";
import { normalizeRenewalBaseUrl } from "@/lib/renewal-links";

export async function updateRenewalSettings(input: unknown) {
  if (!(await isAdminSession())) return { ok: false, error: "请登录后保存设置。" };
  const value = normalizeRenewalBaseUrl(input);
  if (value === null) return { ok: false, error: "请输入不含路径、凭据、查询参数或片段的 HTTP 或 HTTPS 站点地址。" };
  setRenewalBaseUrl(db, value);
  revalidatePath("/settings");
  return { ok: true };
}

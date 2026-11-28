import { cookies } from "next/headers";
import { AUTH_COOKIE_NAME, verifySessionToken } from "@/lib/auth";

export async function isAdminSession(): Promise<boolean> {
  try {
    return await verifySessionToken((await cookies()).get(AUTH_COOKIE_NAME)?.value);
  } catch { return false; }
}

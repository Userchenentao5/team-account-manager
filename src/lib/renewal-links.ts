/** Shared validation for settings, email links and login return targets. */
export function normalizeRenewalBaseUrl(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 500) return null;
  const value = input.trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    const local = process.env.NODE_ENV !== "production" && url.hostname === "localhost";
    if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
        url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    return url.origin;
  } catch { return null; }
}

export function renewalReturnPath(input: unknown): string {
  if (typeof input !== "string") return "/";
  // Restrict the entire path, not just its prefix; never accept an arbitrary URL.
  return /^\/renewal-confirmation\?token=[a-f0-9]{64}$/.test(input) ? input : "/";
}

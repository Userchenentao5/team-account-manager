import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", ...(process.env.APP_DEV_ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()).filter(Boolean)],
  // Framework dev access logs otherwise include the credential and login return URL.
  logging: { serverFunctions: false, incomingRequests: { ignore: [/\/renewal-confirmation(?:[/?]|$)/, /\/login(?:[/?]|$)/] } },
  async headers() {
    return ["/renewal-confirmation", "/api/renewal-confirmation", "/login"].map(source => ({ source, headers: [
      { key: "Cache-Control", value: "private, no-store" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ] }));
  },
};

export default nextConfig;

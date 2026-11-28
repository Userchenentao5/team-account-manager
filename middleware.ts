import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE_NAME, verifySessionToken } from "@/lib/auth";
import { renewalReturnPath } from "@/lib/renewal-links";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Only these two endpoints accept a scoped one-time email capability.
  if (pathname === "/api/renewal-confirmation" || pathname === "/renewal-confirmation") return NextResponse.next();

  let authenticated = false;
  try {
    authenticated = await verifySessionToken(
      request.cookies.get(AUTH_COOKIE_NAME)?.value,
    );
  } catch {
    authenticated = false;
  }

  if (pathname === "/login") {
    if (!authenticated) return NextResponse.next();

    const homeUrl = request.nextUrl.clone();
    return NextResponse.redirect(new URL(renewalReturnPath(request.nextUrl.searchParams.get("returnTo")), homeUrl));
  }

  if (authenticated) return NextResponse.next();

  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  const returnTo = renewalReturnPath(pathname + request.nextUrl.search);
  if (returnTo !== "/") loginUrl.searchParams.set("returnTo", returnTo);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!api/health|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};

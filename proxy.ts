import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Local-only guard. The server binds to 127.0.0.1, and this additionally:
//  - rejects requests whose Host is not localhost/127.0.0.1 (DNS-rebinding defence)
//  - rejects API requests carrying an Origin that is not this same origin (CSRF defence)
const ALLOWED_HOSTS = new Set(["127.0.0.1", "localhost"]);

export function proxy(req: NextRequest) {
  const host = req.headers.get("host") ?? "";
  const hostname = host.split(":")[0];
  if (!ALLOWED_HOSTS.has(hostname)) {
    return new NextResponse("Forbidden host", { status: 403 });
  }
  if (req.nextUrl.pathname.startsWith("/api/")) {
    const origin = req.headers.get("origin");
    if (origin && new URL(origin).host !== host) {
      return new NextResponse("Forbidden origin", { status: 403 });
    }
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };

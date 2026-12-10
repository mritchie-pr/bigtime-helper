import { NextResponse } from "next/server";
import { checkBigTime } from "@/lib/services/bigtime";
import { checkGithub } from "@/lib/services/github";
import { checkMicrosoft } from "@/lib/services/microsoft";
import type { ServiceId } from "@/lib/status";

const checks = { github: checkGithub, microsoft: checkMicrosoft, bigtime: checkBigTime };

// GET /api/status            -> all services
// GET /api/status?only=github -> one service (used by per-row Retry)
export async function GET(req: Request) {
  const only = new URL(req.url).searchParams.get("only") as ServiceId | null;
  if (only) {
    if (!(only in checks)) return NextResponse.json({ error: "unknown service" }, { status: 400 });
    return NextResponse.json({ services: [await checks[only]()] });
  }
  const services = await Promise.all(Object.values(checks).map((c) => c()));
  return NextResponse.json({ services });
}

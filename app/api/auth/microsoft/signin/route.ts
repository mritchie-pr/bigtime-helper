import { NextResponse } from "next/server";
import { startSignIn } from "@/lib/services/microsoft";

// POST only. proxy.ts rejects cross-origin requests to /api/*.
export async function POST() {
  return NextResponse.json(await startSignIn());
}

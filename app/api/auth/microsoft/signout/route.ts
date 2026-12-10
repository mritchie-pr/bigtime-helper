import { NextResponse } from "next/server";
import { signOut } from "@/lib/services/microsoft";

export async function POST() {
  await signOut();
  return NextResponse.json({ ok: true });
}

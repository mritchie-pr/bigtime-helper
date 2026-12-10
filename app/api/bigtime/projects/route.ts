import { NextResponse } from "next/server";
import { listProjects } from "@/lib/services/bigtime";

export async function GET() {
  try {
    return NextResponse.json({ projects: await listProjects() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

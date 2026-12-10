import { NextResponse } from "next/server";
import { listTasks } from "@/lib/services/bigtime";

export async function GET(req: Request) {
  const project = Number(new URL(req.url).searchParams.get("project"));
  if (!Number.isInteger(project) || project <= 0) return NextResponse.json({ error: "project required" }, { status: 400 });
  try {
    return NextResponse.json({ tasks: await listTasks(project) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

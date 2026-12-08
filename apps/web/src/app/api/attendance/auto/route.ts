// The door the CMA Office phone app uses for auto attendance by office WiFi (see lib/autoAttendance.ts).
import { NextResponse } from "next/server";
import { handleAuto } from "@/lib/autoAttendance";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const r = await handleAuto(req);
    return NextResponse.json(r.body, { status: r.status });
  } catch (e) {
    console.error("auto attendance", e);
    return NextResponse.json({ msg: "Server error, will try again" }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { getIntent, deleteIntent } from "@/lib/intentStore";
import { isTerminal } from "@/lib/agentIntent";

export const dynamic = "force-dynamic";

/** Status endpoint polled by both the run page and the Claude Code agent. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const record = getIntent(id);
  if (!record) {
    return NextResponse.json({ error: `Unknown intent ${id}` }, { status: 404 });
  }
  return NextResponse.json({ intent: record, terminal: isTerminal(record.stage) });
}

/** Removes a finished run from the dashboard. Purely cosmetic — nothing on-chain changes. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { deleted, reason } = deleteIntent(id);
  if (!deleted) {
    return NextResponse.json({ error: reason }, { status: reason?.startsWith("Unknown") ? 404 : 409 });
  }
  return NextResponse.json({ deleted: true, id });
}

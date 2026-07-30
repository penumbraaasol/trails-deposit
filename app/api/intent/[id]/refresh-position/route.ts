import { NextResponse } from "next/server";
import { getIntent } from "@/lib/intentStore";
import { refreshPosition } from "@/lib/executor";

export const dynamic = "force-dynamic";

// Re-reads the receipt-token balance for a finished run and stores it.
//
// Exists because the position read is best-effort during execution — an RPC hiccup (or,
// before it was fixed, querying the wrong chain) leaves a successful deposit with no
// position recorded, and therefore no "Where the money is now" card. This lets that be
// repaired without re-running anything on-chain. Read-only with respect to the chain.

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const record = getIntent(id);
  if (!record) {
    return NextResponse.json({ error: `Unknown intent ${id}` }, { status: 404 });
  }
  if (record.stage !== "done") {
    return NextResponse.json(
      { error: `Intent ${id} is at stage "${record.stage}"; only a completed run has a position.` },
      { status: 409 },
    );
  }

  try {
    const updated = await refreshPosition(id, record.spec);
    if (!updated.position) {
      return NextResponse.json(
        { error: "Could not read a position for this run — the receipt token returned nothing." },
        { status: 502 },
      );
    }
    return NextResponse.json({ refreshed: true, position: updated.position });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

import { NextResponse } from "next/server";
import { getIntent } from "@/lib/intentStore";
import { execute } from "@/lib/executor";

export const dynamic = "force-dynamic";

// The one endpoint in this app that moves money without a human signature.
// It returns immediately and lets execute() run detached, because the full
// bridge + deposit takes minutes — far longer than a request should be held open.
// Progress is observed through GET /api/intent/[id], not through this response.

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const record = getIntent(id);
  if (!record) {
    return NextResponse.json({ error: `Unknown intent ${id}` }, { status: 404 });
  }
  if (record.stage !== "queued") {
    // Without this, a double-POST (agent retry, page refresh) would broadcast a
    // second deposit for an intent that is already in flight.
    return NextResponse.json(
      { error: `Intent ${id} is already at stage "${record.stage}" and cannot be re-run.` },
      { status: 409 },
    );
  }
  const hasSigner =
    Boolean(process.env.AGENT_PRIVATE_KEY) ||
    (Boolean(process.env.AGENT_ZERION_WALLET) && Boolean(process.env.AGENT_OWNER_ADDRESS));
  if (!hasSigner) {
    return NextResponse.json(
      {
        error:
          "No signer configured — unattended execution is disabled. Set AGENT_ZERION_WALLET + " +
          "AGENT_OWNER_ADDRESS (signs via the Zerion agent token, no passphrase) or AGENT_PRIVATE_KEY. See .env.example.",
      },
      { status: 501 },
    );
  }

  void execute(id, record.spec);

  return NextResponse.json({ started: true, intent: { ...record, stage: "quoting" } }, { status: 202 });
}

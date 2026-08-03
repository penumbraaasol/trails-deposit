import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getIntent } from "@/lib/intentStore";
import { execute } from "@/lib/executor";

export const dynamic = "force-dynamic";

// The one endpoint in this app that moves money without a human signature.
// It returns immediately and lets execute() run detached, because the full
// bridge + deposit takes minutes — far longer than a request should be held open.
// Progress is observed through GET /api/intent/[id], not through this response.

/**
 * Fails CLOSED: if a signer is configured, a shared secret is mandatory.
 *
 * Without this, any host that can reach the server can spend the owner's funds up to
 * the daily cap — no wallet, no signature, no session. That is not only a deployment
 * concern: `next dev` binds the LAN too, so an unguarded local server is reachable by
 * anything on the same network.
 *
 * Deliberately refuses rather than falling back to "open" when the secret is missing —
 * a misconfigured deployment must not silently become a public spending endpoint.
 */
function authorize(request: Request): { ok: true } | { ok: false; status: number; error: string } {
  const secret = process.env.AGENT_EXECUTE_SECRET;
  if (!secret) {
    return {
      ok: false,
      status: 500,
      error:
        "AGENT_EXECUTE_SECRET is not set. A signer is configured, so this endpoint can move funds and " +
        "refuses to run unauthenticated. Set it and send it as the x-agent-secret header.",
    };
  }

  const provided = request.headers.get("x-agent-secret") ?? "";
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  // Length check first: timingSafeEqual throws on mismatched lengths.
  const match = a.length === b.length && timingSafeEqual(a, b);
  if (!match) {
    return { ok: false, status: 401, error: "Missing or invalid x-agent-secret header." };
  }
  return { ok: true };
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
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

  // Only reached when a signer exists, i.e. when this endpoint can actually spend.
  const auth = authorize(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  void execute(id, record.spec);

  return NextResponse.json({ started: true, intent: { ...record, stage: "quoting" } }, { status: 202 });
}

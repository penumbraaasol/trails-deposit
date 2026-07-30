import { NextResponse } from "next/server";
import { createIntent, listIntents } from "@/lib/intentStore";
import { limits, spentLast24h } from "@/lib/guardrails";
import { isValidAddress } from "@/lib/validation";
import type { IntentSpec } from "@/lib/agentIntent";

// Intents are created here but NOT executed here — the agent calls
// POST /api/intent/[id]/execute separately. Splitting the two means a parsed intent
// can be inspected (in the run UI, or by the agent) before anything moves.

export const dynamic = "force-dynamic";

const REQUIRED: Array<keyof IntentSpec> = [
  "prompt",
  "originChain",
  "originToken",
  "originAmount",
  "destinationChain",
  "destinationToken",
  "destinationAddress",
];

export async function GET() {
  return NextResponse.json({
    intents: listIntents(),
    limits: limits(),
    spentLast24h: spentLast24h(),
  });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const spec = body as Partial<IntentSpec>;
  for (const field of REQUIRED) {
    if (typeof spec[field] !== "string" || (spec[field] as string).trim() === "") {
      return NextResponse.json({ error: `${field} is required` }, { status: 400 });
    }
  }
  if (!isValidAddress(spec.destinationAddress as string)) {
    return NextResponse.json({ error: "destinationAddress must be a 0x address" }, { status: 400 });
  }
  if (!/^\d*\.?\d+$/.test((spec.originAmount as string).trim())) {
    return NextResponse.json({ error: "originAmount must be a positive decimal number" }, { status: 400 });
  }
  // A vault deposit encodes its amount literally into the destination call, so it
  // must be stated explicitly rather than inferred from the origin side.
  if (spec.marketId) {
    if (typeof spec.vaultAmount !== "string" || !/^\d*\.?\d+$/.test(spec.vaultAmount.trim())) {
      return NextResponse.json(
        { error: "vaultAmount is required with marketId: the exact amount to land in the vault, in destination-token units" },
        { status: 400 },
      );
    }
  }

  const record = createIntent(spec as IntentSpec);
  return NextResponse.json({ intent: record, runUrl: `/run/${record.id}` }, { status: 201 });
}

import { NextResponse } from "next/server";
import { findMatchingMarkets } from "@/lib/trailsMarkets";
import { checkRateLimit, clientIp } from "@/lib/rateLimit";

const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;
const MAX_SYMBOLS = 30;

export async function POST(request: Request) {
  const { ok, retryAfterSeconds } = checkRateLimit(`vault-suggestions:${clientIp(request)}`, RATE_LIMIT, RATE_WINDOW_MS);
  if (!ok) {
    return NextResponse.json(
      { error: "Too many requests from this connection. Please wait a bit and try again." },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const symbols = (body as { symbols?: unknown })?.symbols;
  if (!Array.isArray(symbols) || !symbols.every((s) => typeof s === "string")) {
    return NextResponse.json({ error: "symbols must be an array of strings" }, { status: 400 });
  }

  try {
    const result = await findMatchingMarkets(symbols.slice(0, MAX_SYMBOLS));
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error fetching vault suggestions";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

import { NextResponse } from "next/server";
import { resolveAddress } from "@/lib/ens";
import { fetchWalletBundle } from "@/lib/zerion";
import { checkRateLimit, clientIp } from "@/lib/rateLimit";

const RATE_LIMIT = 15;
const RATE_WINDOW_MS = 60_000;

export async function POST(request: Request) {
  const { ok, retryAfterSeconds } = checkRateLimit(`wallet:${clientIp(request)}`, RATE_LIMIT, RATE_WINDOW_MS);
  if (!ok) {
    return NextResponse.json(
      { error: "Too many lookups from this connection. Please wait a bit and try again." },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const input = (body as { address?: unknown })?.address;
  if (typeof input !== "string" || input.trim().length === 0) {
    return NextResponse.json({ error: "address is required" }, { status: 400 });
  }

  const address = await resolveAddress(input);
  if (!address) {
    return NextResponse.json(
      { error: "Could not resolve input to a valid address (not a 0x address or a resolvable ENS name)" },
      { status: 400 },
    );
  }

  try {
    const { portfolio, positions, pnl, pnlByAsset } = await fetchWalletBundle(address);
    return NextResponse.json({ address, portfolio, positions, pnl, pnlByAsset });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error fetching wallet data";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

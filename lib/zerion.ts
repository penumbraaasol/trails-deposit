const ZERION_BASE = "https://api.zerion.io/v1";

function authHeader(): string {
  const key = process.env.ZERION_API_KEY;
  if (!key) {
    throw new Error("ZERION_API_KEY is not configured on the server");
  }
  return `Basic ${Buffer.from(`${key}:`).toString("base64")}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function zerionGet(path: string, attempt = 0): Promise<unknown> {
  const res = await fetch(`${ZERION_BASE}${path}`, {
    headers: {
      accept: "application/json",
      authorization: authHeader(),
    },
    // Portfolio/PnL data is fine to cache briefly at the edge; avoid hammering
    // the shared server-side API key on every render.
    next: { revalidate: 30 },
  });

  if (res.status === 429 && attempt < 2) {
    // Lower-tier Zerion keys (e.g. "demo") allow as little as 1 req/sec.
    // Respect the reset window the API reports instead of guessing.
    const resetSeconds = Number(res.headers.get("ratelimit-reset") ?? res.headers.get("ratelimit-org-second-reset") ?? 1);
    await sleep(Math.min(Math.max(resetSeconds, 1), 5) * 1000 + 200);
    return zerionGet(path, attempt + 1);
  }

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Zerion API error ${res.status}: ${body}`);
  }

  return res.json();
}

export function fetchPortfolio(address: string) {
  return zerionGet(`/wallets/${address}/portfolio?currency=usd`);
}

export function fetchPositions(address: string) {
  return zerionGet(
    `/wallets/${address}/positions/?currency=usd&filter[positions]=no_filter&sort=-value`,
  );
}

export function fetchPnl(address: string) {
  return zerionGet(`/wallets/${address}/pnl?currency=usd`);
}

/**
 * Per-asset PnL breakdown. Zerion's /pnl only returns `breakdown.by_id` when
 * the request is scoped with filter[fungible_ids] — pass the fungible IDs
 * pulled from the wallet's own positions response (max 100 per Zerion's limit).
 */
export function fetchPnlByFungibleIds(address: string, fungibleIds: string[]) {
  if (fungibleIds.length === 0) return Promise.resolve(null);
  const ids = fungibleIds.slice(0, 100).join(",");
  return zerionGet(`/wallets/${address}/pnl?currency=usd&filter[fungible_ids]=${encodeURIComponent(ids)}`);
}

/**
 * Fetches portfolio + positions + pnl (+ per-asset pnl breakdown) for a wallet.
 * Calls are made sequentially rather than in parallel: some Zerion API key
 * tiers (e.g. the free "demo" tier) allow as little as 1 request/second, and
 * bursting 3-4 calls at once trips a 429 immediately.
 */
export async function fetchWalletBundle(address: string) {
  const portfolio = await zerionGet(`/wallets/${address}/portfolio?currency=usd`);
  const positions = await fetchPositions(address);
  const pnl = await fetchPnl(address);

  const fungibleIds = Array.from(
    new Set(
      ((positions as { data: Array<{ relationships: { fungible: { data: { id: string } } } }> }).data ?? []).map(
        (p) => p.relationships.fungible.data.id,
      ),
    ),
  );

  // Best-effort: per-asset PnL breakdown isn't essential to render the page,
  // so a failure here shouldn't fail the whole request.
  const pnlByAsset = await fetchPnlByFungibleIds(address, fungibleIds).catch(() => null);

  return { portfolio, positions, pnl, pnlByAsset };
}

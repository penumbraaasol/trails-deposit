import { TrailsApi, type YieldMarket } from "@0xtrails/api";

// Deliberately importing the low-level @0xtrails/api client here, not the
// getTrailsClient()/getEarnMarkets() helpers from the root "0xtrails" package —
// that package's entry point is marked "use client" (it re-exports the Earn/Fund
// widgets alongside everything else), so importing anything from it in a server
// route throws at runtime. @0xtrails/api has no such restriction.
const POLYGON_CHAIN_ID = "137";

export interface MarketSuggestion {
  id: string;
  symbol: string;
  tokenAddress: string | undefined;
  protocol: string;
  apy: number | undefined;
  tvlUsd: number | undefined;
}

const SUGGESTIONS_LIMIT = 5;

function getClient(): TrailsApi | null {
  const apiKey = process.env.NEXT_PUBLIC_TRAILS_API_KEY;
  if (!apiKey) return null;
  // Same key used client-side by the widget — Trails doesn't have a separate
  // secret-tier key, so reusing it server-side here is expected, not a leak.
  return new TrailsApi(apiKey);
}

function toSuggestion(market: YieldMarket): MarketSuggestion {
  return {
    id: market.id,
    symbol: market.token.symbol,
    tokenAddress: market.token.address,
    protocol: market.metadata?.name || market.providerId,
    apy: market.rewardRate?.total,
    tvlUsd: market.statistics?.tvlUsd ? Number(market.statistics.tvlUsd) : undefined,
  };
}

export interface MarketCheck {
  ok: boolean;
  reason?: string;
  market?: { id: string; protocol: string; apy?: number; tvlUsd?: number; tokenAddress?: string };
}

/**
 * Confirms a marketId is a real Polygon market that Trails currently lists and is
 * accepting deposits into.
 *
 * This is the guardrail that replaces a hardcoded destination allowlist: any vault
 * Trails offers is fair game, but an address the agent invented is not. Without it,
 * an empty AGENT_DESTINATION_ALLOWLIST would mean "any address at all", which is a
 * much weaker claim than "any Trails vault".
 *
 * Also enforces a TVL floor. Trails lists several Polygon markets holding $0–2 of
 * total value; those are effectively dead and are not what "a vault that makes sense"
 * means, so they're refused unless the floor is lowered explicitly.
 */
export async function validateMarket(marketId: string, minTvlUsd: number): Promise<MarketCheck> {
  const client = getClient();
  if (!client) return { ok: false, reason: "Trails API key is not configured; cannot validate the market." };

  const { items } = await client.yieldGetMarkets({ chainId: POLYGON_CHAIN_ID, limit: 100 });
  const market = items.find((m) => m.id.toLowerCase() === marketId.toLowerCase());

  if (!market) {
    return { ok: false, reason: `"${marketId}" is not a Polygon market currently listed by Trails.` };
  }
  if (!market.status.enter) {
    return { ok: false, reason: `Market "${marketId}" is not accepting deposits right now.` };
  }

  const tvlUsd = market.statistics?.tvlUsd ? Number(market.statistics.tvlUsd) : 0;
  if (tvlUsd < minTvlUsd) {
    return {
      ok: false,
      reason: `Market "${marketId}" holds only $${tvlUsd.toLocaleString()} TVL, below the $${minTvlUsd.toLocaleString()} floor (AGENT_MIN_TVL_USD).`,
    };
  }

  return {
    ok: true,
    market: {
      id: market.id,
      protocol: market.metadata?.name || market.providerId,
      apy: market.rewardRate?.total,
      tvlUsd,
      tokenAddress: market.token.address,
    },
  };
}

/**
 * Cross-references a wallet's held token symbols against live Polygon vaults/lending
 * markets available through Trails. Runs entirely server-side.
 */
export async function findMatchingMarkets(
  heldSymbols: string[],
): Promise<{ matched: MarketSuggestion[]; fallback: boolean }> {
  const client = getClient();
  if (!client) return { matched: [], fallback: false };

  const { items } = await client.yieldGetMarkets({ chainId: POLYGON_CHAIN_ID, limit: 100 });
  const acceptingDeposits = items.filter((m) => m.status.enter);

  const wanted = new Set(heldSymbols.map((s) => s.toUpperCase()));
  const matched = acceptingDeposits
    .filter((m) => [m.token, ...m.tokens].some((t) => wanted.has(t.symbol.toUpperCase())))
    .sort((a, b) => (b.rewardRate?.total ?? 0) - (a.rewardRate?.total ?? 0))
    .slice(0, SUGGESTIONS_LIMIT)
    .map(toSuggestion);

  if (matched.length > 0) {
    return { matched, fallback: false };
  }

  // Nothing held matches an available vault — fall back to the general top-APY list
  // so the section never renders empty. Caller is responsible for labeling this
  // clearly as "general," not personalized.
  const general = acceptingDeposits
    .sort((a, b) => (b.rewardRate?.total ?? 0) - (a.rewardRate?.total ?? 0))
    .slice(0, SUGGESTIONS_LIMIT)
    .map(toSuggestion);

  return { matched: general, fallback: true };
}

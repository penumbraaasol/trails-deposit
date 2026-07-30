import { listIntents } from "@/lib/intentStore";
import type { IntentSpec } from "@/lib/agentIntent";
import { chainIdFor } from "@/lib/agentIntent";

// IMPORTANT — why this file exists.
//
// The Zerion agent-token policy system (chain locks, allowlists, deny-transfers,
// expiry) gates the *Zerion CLI's* own commands. It is not a sandbox around the
// private key. This app signs Trails intents directly with viem, which never goes
// through the Zerion CLI, so none of those policies apply to anything here.
//
// These checks are therefore the only thing standing between a misparsed sentence
// and a real, irreversible transfer. Treat them as load-bearing.

export interface GuardrailVerdict {
  allowed: boolean;
  reason?: string;
  estimatedUsd?: number;
}

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function list(name: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (!raw) return fallback;
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function limits() {
  return {
    // Defaults are deliberately tiny — this is a demo/test setup, and an unattended
    // executor should fail closed on amount before it fails open. Raise explicitly.
    /** Hard cap on a single intent's notional value. */
    maxUsdPerIntent: num("AGENT_MAX_USD_PER_INTENT", 5),
    /** Rolling 24h cap across every intent this store has seen. */
    maxUsdPerDay: num("AGENT_MAX_USD_PER_DAY", 25),
    originChains: list("AGENT_ALLOWED_ORIGIN_CHAINS", ["ethereum", "base", "arbitrum", "polygon"]),
    destinationChains: list("AGENT_ALLOWED_DESTINATION_CHAINS", ["polygon"]),
    /**
     * Optional extra pin. When empty, the destination is not unconstrained — the
     * executor still requires the marketId to be a live Trails market via
     * validateMarket(), so "any Trails vault" is allowed but an invented address
     * is not. Populate this only to restrict further than that.
     */
    destinationAllowlist: list("AGENT_DESTINATION_ALLOWLIST", []),
    /** Refuse near-empty vaults; several Trails Polygon markets hold under $5. */
    minTvlUsd: num("AGENT_MIN_TVL_USD", 10_000),
  };
}

/** Sum of estimated USD for intents that actually moved (or are moving) in the last 24h. */
export function spentLast24h(): number {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return listIntents()
    .filter((r) => new Date(r.createdAt).getTime() >= cutoff)
    .filter((r) => r.stage !== "blocked" && r.stage !== "failed")
    .reduce((sum, r) => sum + (r.estimatedUsd ?? 0), 0);
}

export function check(spec: IntentSpec, estimatedUsd: number | undefined): GuardrailVerdict {
  const l = limits();

  if (chainIdFor(spec.originChain) === undefined) {
    return { allowed: false, reason: `Unknown origin chain "${spec.originChain}"` };
  }
  if (chainIdFor(spec.destinationChain) === undefined) {
    return { allowed: false, reason: `Unknown destination chain "${spec.destinationChain}"` };
  }
  if (!l.originChains.includes(spec.originChain.toLowerCase())) {
    return {
      allowed: false,
      reason: `Origin chain "${spec.originChain}" is not in AGENT_ALLOWED_ORIGIN_CHAINS (${l.originChains.join(", ")})`,
    };
  }
  if (!l.destinationChains.includes(spec.destinationChain.toLowerCase())) {
    return {
      allowed: false,
      reason: `Destination chain "${spec.destinationChain}" is not in AGENT_ALLOWED_DESTINATION_CHAINS (${l.destinationChains.join(", ")})`,
    };
  }
  if (l.destinationAllowlist.length > 0 && !l.destinationAllowlist.includes(spec.destinationAddress.toLowerCase())) {
    return {
      allowed: false,
      reason: `Destination ${spec.destinationAddress} is not in AGENT_DESTINATION_ALLOWLIST`,
    };
  }

  // An unpriced intent is refused rather than assumed cheap — "we couldn't value it"
  // must never be the reason a spend cap is skipped.
  if (estimatedUsd === undefined) {
    return { allowed: false, reason: "Could not estimate USD value of this intent; refusing to execute unpriced." };
  }
  if (estimatedUsd > l.maxUsdPerIntent) {
    return {
      allowed: false,
      reason: `Intent is ~$${estimatedUsd.toFixed(2)}, over the per-intent cap of $${l.maxUsdPerIntent}. Raise AGENT_MAX_USD_PER_INTENT to allow it.`,
    };
  }

  const spent = spentLast24h();
  if (spent + estimatedUsd > l.maxUsdPerDay) {
    return {
      allowed: false,
      reason: `Would bring 24h agent spend to ~$${(spent + estimatedUsd).toFixed(2)}, over the daily cap of $${l.maxUsdPerDay}.`,
    };
  }

  return { allowed: true, estimatedUsd };
}

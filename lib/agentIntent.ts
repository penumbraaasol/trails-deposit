// Shared types for agent-driven intents.
//
// An "agent intent" is a deposit that a Claude Code session describes in natural
// language, hands to this app over /api/intent, and then watches execute. Unlike
// the Earn widget in components/VaultDepositWidget.tsx — where the visitor connects
// their own wallet and signs — these run *unattended*: the server holds a signing
// key and moves real funds without a human in the loop. See lib/executor.ts and
// lib/guardrails.ts, and the warning in .env.example.

export const STAGES = [
  "queued",
  "quoting",
  "committing",
  "depositing",
  "settling",
  "done",
  "failed",
  "blocked",
] as const;

export type Stage = (typeof STAGES)[number];

/** Terminal stages — the agent stops polling once one of these is reached. */
export const TERMINAL_STAGES: readonly Stage[] = ["done", "failed", "blocked"];

export function isTerminal(stage: Stage): boolean {
  return TERMINAL_STAGES.includes(stage);
}

/**
 * What the agent parsed the user's sentence into. Deliberately small: every field
 * here has to survive a round-trip through JSON and be re-readable by a human in
 * the run UI, because this is the record of what was authorized.
 */
export interface IntentSpec {
  /** Verbatim user sentence, kept so the run page can show what was actually asked. */
  prompt: string;
  originChain: string;
  originToken: string;
  /**
   * Human-readable origin amount, e.g. "0.01". Used only for plain bridges
   * (no marketId). Vault deposits are quoted EXACT_OUTPUT, so Trails computes the
   * origin amount from `vaultAmount` instead and this value is ignored.
   */
  originAmount: string;
  /**
   * Human-readable amount that must land IN the vault, in destination-token units.
   * Required whenever `marketId` is set: the deposit call names this number
   * literally, so it has to be exact.
   */
  vaultAmount?: string;
  destinationChain: string;
  destinationToken: string;
  /** Vault/market contract that receives the deposit. */
  destinationAddress: string;
  /** Informational: which market the agent matched, for display only. */
  marketId?: string;
  marketLabel?: string;
  apy?: number;
}

export interface StageEvent {
  stage: Stage;
  at: string;
  note?: string;
}

export interface IntentRecord {
  id: string;
  spec: IntentSpec;
  stage: Stage;
  /** Append-only log — the run page renders this directly as a timeline. */
  events: StageEvent[];
  ownerAddress?: string;
  intentId?: string;
  /** The wallet's own transfer funding the intent — looks like a plain send. */
  depositTxHash?: string;
  /**
   * The transaction where the vault deposit actually executed. On a cross-chain run
   * this is Trails' destination transaction; same-chain there is no destination leg
   * and the router does everything in the origin transaction, so that one is used.
   * This is the transaction a user actually wants to look at.
   */
  settlementTxHash?: string;
  /** Chain the settlement landed on — settlement and deposit differ cross-chain. */
  settlementChain?: string;
  /**
   * Proof of where the money ended up: the receipt token minted by the vault
   * (aToken for Aave, shares for ERC-4626). This balance IS the position.
   */
  position?: {
    tokenAddress: string;
    symbol: string;
    amount: string;
    protocol: string;
    /**
     * Deep link into the protocol's own app so the position can be checked against
     * the source of truth rather than this dashboard. Only set for protocols whose
     * URL scheme is known — never guessed, since a dead "verify" link is worse than
     * no link at all.
     */
    verifyUrl?: string;
    verifyLabel?: string;
  };
  estimatedUsd?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export const CHAIN_IDS: Record<string, number> = {
  ethereum: 1,
  optimism: 10,
  bsc: 56,
  polygon: 137,
  unichain: 130,
  base: 8453,
  arbitrum: 42161,
  avalanche: 43114,
};

export function chainIdFor(name: string): number | undefined {
  return CHAIN_IDS[name.toLowerCase()];
}

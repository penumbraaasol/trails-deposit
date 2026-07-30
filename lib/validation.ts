export const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export const ALLOWED_CHAINS = [
  "ethereum",
  "base",
  "arbitrum",
  "optimism",
  "polygon",
  "unichain",
  "bsc",
  "avalanche",
] as const;

export type AllowedChain = (typeof ALLOWED_CHAINS)[number];

export const CHAIN_LABELS: Record<AllowedChain, string> = {
  ethereum: "Ethereum",
  base: "Base",
  arbitrum: "Arbitrum",
  optimism: "Optimism",
  polygon: "Polygon",
  unichain: "Unichain",
  bsc: "BNB Chain",
  avalanche: "Avalanche",
};

export function isAllowedChain(chain: string): chain is AllowedChain {
  return (ALLOWED_CHAINS as readonly string[]).includes(chain);
}

export function isValidAddress(value: string): boolean {
  return ADDRESS_RE.test(value);
}

/** Loose check for something that looks like an ENS name (no on-chain validation). */
export function looksLikeEns(value: string): boolean {
  return /^[a-z0-9-]+\.eth$/i.test(value.trim());
}

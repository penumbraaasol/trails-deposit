import { createPublicClient, http, isAddress } from "viem";
import { mainnet } from "viem/chains";
import { looksLikeEns } from "./validation";

const client = createPublicClient({
  chain: mainnet,
  transport: http(process.env.MAINNET_RPC_URL || undefined),
});

/**
 * Resolves user input to a checksummed EVM address.
 * Passes 0x-addresses through unchanged; resolves *.eth via ENS.
 * Returns null if the input is neither a valid address nor a resolvable ENS name.
 */
export async function resolveAddress(input: string): Promise<string | null> {
  const trimmed = input.trim();

  if (isAddress(trimmed)) {
    return trimmed;
  }

  if (!looksLikeEns(trimmed)) {
    return null;
  }

  const resolved = await client.getEnsAddress({ name: trimmed.toLowerCase() });
  return resolved ?? null;
}

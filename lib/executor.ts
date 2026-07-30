import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { TrailsApi, TradeType } from "@0xtrails/api";
import { createWalletClient, createPublicClient, http, parseUnits, formatUnits, type Chain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet, polygon, base, arbitrum, optimism, bsc, avalanche } from "viem/chains";
import { advance } from "@/lib/intentStore";
import { check as checkGuardrails, limits } from "@/lib/guardrails";
import { buildDepositTarget, buildVerifyLink, AAVE_RESERVE_DATA_ABI, type DepositTarget } from "@/lib/vaultAdapters";
import { validateMarket } from "@/lib/trailsMarkets";
import { chainIdFor, type IntentSpec, type IntentRecord } from "@/lib/agentIntent";

// Unattended executor. This module signs and broadcasts real transactions with no
// human approval step — that is its entire purpose, and the reason lib/guardrails.ts
// is consulted *between* quoting and committing rather than at the edge: the quote is
// what tells us the intent's real USD value, so the cap can only be enforced once we
// have it.
//
// Deliberately uses @0xtrails/api and not the root "0xtrails" package: the latter's
// entry point is marked "use client" (same reason noted in lib/trailsMarkets.ts).

const CHAINS: Record<number, Chain> = {
  1: mainnet,
  10: optimism,
  56: bsc,
  137: polygon,
  8453: base,
  42161: arbitrum,
  43114: avalanche,
};

/** Trails accepts the zero address for a chain's native asset (verified against the live quote API). */
export const NATIVE_TOKEN = "0x0000000000000000000000000000000000000000";

const TOKENS: Record<number, Record<string, { address: string; decimals: number }>> = {
  1: {
    ETH: { address: NATIVE_TOKEN, decimals: 18 },
    USDC: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 },
    USDT: { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 },
    WETH: { address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 },
  },
  137: {
    POL: { address: NATIVE_TOKEN, decimals: 18 },
    MATIC: { address: NATIVE_TOKEN, decimals: 18 },
    USDC: { address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", decimals: 6 },
    "USDC.E": { address: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", decimals: 6 },
    USDT: { address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", decimals: 6 },
    WETH: { address: "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619", decimals: 18 },
  },
  8453: {
    ETH: { address: NATIVE_TOKEN, decimals: 18 },
    USDC: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 },
    USDT: { address: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2", decimals: 6 },
  },
  42161: {
    ETH: { address: NATIVE_TOKEN, decimals: 18 },
    USDC: { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6 },
  },
};

export function resolveToken(chainId: number, token: string): { address: string; decimals: number } {
  if (/^0x[a-fA-F0-9]{40}$/.test(token)) {
    // A raw address carries no decimals; 18 is the ERC-20 default and the only safe
    // guess. Callers wanting a 6-decimal token should pass the symbol instead.
    return { address: token, decimals: 18 };
  }
  const found = TOKENS[chainId]?.[token.toUpperCase()];
  if (!found) {
    throw new Error(`Unknown token "${token}" on chain ${chainId}. Pass a contract address instead.`);
  }
  return found;
}

const execFileAsync = promisify(execFile);

/** `transfer(address,uint256)` — the only origin shape the Zerion signer can produce. */
const ERC20_TRANSFER_SELECTOR = "0xa9059cbb";

type Signer =
  | { kind: "privateKey"; address: `0x${string}`; account: ReturnType<typeof privateKeyToAccount> }
  | { kind: "zerion"; address: `0x${string}`; wallet: string };

/**
 * Two ways to sign the origin deposit:
 *
 *  - "privateKey": a raw key in AGENT_PRIVATE_KEY, signed locally with viem. Handles
 *    any deposit shape, including native transfers.
 *  - "zerion": no key at all. The Zerion CLI signs using its agent token, which
 *    replaces the wallet passphrase entirely (see requireAgentToken in the CLI's
 *    trading commands). The secret never leaves Zerion's encrypted store — strictly
 *    safer than a plaintext key, and it keeps Zerion's policy engine in the path.
 *
 * Private key wins when both are configured, since it's the more capable path.
 */
function resolveSigner(): Signer {
  const key = process.env.AGENT_PRIVATE_KEY;
  if (key) {
    const normalized = key.startsWith("0x") ? key : `0x${key}`;
    const account = privateKeyToAccount(normalized as `0x${string}`);
    return { kind: "privateKey", address: account.address, account };
  }

  const wallet = process.env.AGENT_ZERION_WALLET;
  const address = process.env.AGENT_OWNER_ADDRESS;
  if (wallet && address) {
    return { kind: "zerion", address: address as `0x${string}`, wallet };
  }

  throw new Error(
    "No signer configured. Set AGENT_ZERION_WALLET + AGENT_OWNER_ADDRESS to sign via the " +
      "Zerion agent token (no passphrase needed), or AGENT_PRIVATE_KEY to sign locally.",
  );
}

/**
 * Broadcasts the origin deposit through `zerion send`. Only works when the deposit is
 * an ERC-20 transfer — which is what Trails produces for any ERC-20 origin token.
 *
 * A native-token origin would be a bare value transfer with empty calldata, which is
 * exactly what the wallet's deny-transfers policy rejects, so we fail early with an
 * actionable message rather than letting the CLI refuse it downstream.
 */
async function sendViaZerion(
  signer: Extract<Signer, { kind: "zerion" }>,
  chain: string,
  token: string,
  amount: string,
  recipient: string,
  data: string,
): Promise<`0x${string}`> {
  if (!data.toLowerCase().startsWith(ERC20_TRANSFER_SELECTOR)) {
    throw new Error(
      `Zerion-signed mode handles ERC-20 origins only, but this deposit is a native transfer. ` +
        `Use an ERC-20 origin token (e.g. USDC) or configure AGENT_PRIVATE_KEY.`,
    );
  }

  // execFile with an argument array — never a shell string, since several of these
  // values originate from an agent-parsed sentence.
  const { stdout } = await execFileAsync(
    "zerion",
    ["send", token, amount, "--to", recipient, "--chain", chain, "--wallet", signer.wallet],
    { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 },
  );

  let parsed: { tx?: { hash?: string }; error?: { message?: string } };
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`Could not parse zerion send output: ${stdout.slice(0, 300)}`);
  }
  if (parsed.error) throw new Error(`zerion send failed: ${parsed.error.message ?? "unknown error"}`);
  const hash = parsed.tx?.hash;
  if (!hash) throw new Error(`zerion send returned no transaction hash: ${stdout.slice(0, 300)}`);
  return hash as `0x${string}`;
}

const ERC4626_CAPACITY_ABI = [
  {
    name: "maxDeposit",
    type: "function",
    stateMutability: "view",
    inputs: [{ type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

/**
 * Asks the vault whether it will actually accept this deposit.
 *
 * ERC-4626 requires deposit() to revert when assets exceed maxDeposit(receiver), and
 * Morpho vaults do hit their supply caps — compUSDC on Polygon returns 0 while Trails
 * still reports `status.enter: true`. Without this the run bridges, reverts on the
 * destination call, and refunds: a full round trip of fees for nothing.
 *
 * Only meaningful for ERC-4626. Aave manages caps through a different interface, so
 * there is nothing to read and we let the quote proceed.
 *
 * Returns an error string when the deposit definitely won't fit, otherwise undefined.
 * A failed read is not treated as a refusal — an RPC hiccup shouldn't block a run.
 */
async function checkVaultCapacity(
  client: ReturnType<typeof createPublicClient>,
  target: DepositTarget,
  owner: `0x${string}`,
  amount: bigint,
): Promise<string | undefined> {
  if (target.receipt.kind !== "erc4626") return undefined;
  try {
    const max = (await client.readContract({
      address: target.receipt.vault,
      abi: ERC4626_CAPACITY_ABI,
      functionName: "maxDeposit",
      args: [owner],
    })) as bigint;
    if (max < amount) {
      return max === 0n
        ? `Vault ${target.receipt.vault} is not accepting deposits (maxDeposit is 0) — it is likely at its supply cap.`
        : `Vault ${target.receipt.vault} accepts at most ${max} but this deposit is ${amount}.`;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

const ERC20_READ_ABI = [
  { name: "balanceOf", type: "function", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { name: "symbol", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { name: "decimals", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
] as const;

/**
 * Reads back the receipt token the vault minted. This is the answer to "where did my
 * money go" — the balance itself IS the position, not a pointer to one held elsewhere.
 *
 * Best-effort: a read failure must not turn a successful deposit into a failed run.
 */
async function readPosition(
  client: ReturnType<typeof createPublicClient>,
  target: DepositTarget,
  asset: `0x${string}`,
  owner: `0x${string}`,
  protocol: string,
  marketId: string | undefined,
): Promise<IntentRecord["position"]> {
  try {
    let token: `0x${string}`;
    if (target.receipt.kind === "erc4626") {
      token = target.receipt.vault;
    } else {
      const reserve = await client.readContract({
        address: target.receipt.pool,
        abi: AAVE_RESERVE_DATA_ABI,
        functionName: "getReserveData",
        args: [asset],
      });
      token = reserve.aTokenAddress as `0x${string}`;
    }

    const [balance, symbol, decimals] = await Promise.all([
      client.readContract({ address: token, abi: ERC20_READ_ABI, functionName: "balanceOf", args: [owner] }),
      client.readContract({ address: token, abi: ERC20_READ_ABI, functionName: "symbol" }),
      client.readContract({ address: token, abi: ERC20_READ_ABI, functionName: "decimals" }),
    ]);

    const verify = buildVerifyLink(protocol, marketId);
    return {
      tokenAddress: token,
      symbol: symbol as string,
      amount: formatUnits(balance as bigint, Number(decimals)),
      protocol,
      verifyUrl: verify?.url,
      verifyLabel: verify?.label,
    };
  } catch {
    return undefined;
  }
}

/**
 * Re-reads a finished run's position and stores it. Used by the refresh-position route
 * to repair a record whose position read failed during execution. Touches no chain
 * state — it only calls balanceOf/symbol/decimals.
 */
export async function refreshPosition(id: string, spec: IntentSpec): Promise<IntentRecord> {
  if (!spec.marketId || !spec.vaultAmount) {
    throw new Error("Only vault deposits have a position to refresh.");
  }
  const destinationChainId = chainIdFor(spec.destinationChain);
  if (!destinationChainId || !CHAINS[destinationChainId]) {
    throw new Error(`Unsupported destination chain "${spec.destinationChain}".`);
  }
  const signer = resolveSigner();
  const destinationToken = resolveToken(destinationChainId, spec.destinationToken);
  const target = buildDepositTarget(
    spec.marketId,
    destinationToken.address as `0x${string}`,
    signer.address,
    parseUnits(spec.vaultAmount, destinationToken.decimals),
  );

  // Prefer Trails' own market name over the agent-supplied marketLabel: the label is
  // parsed from a sentence and can be simply wrong (one run was labelled "Flux" for a
  // vault whose providerId is "fluid"). Falls back if the lookup fails.
  const live = await validateMarket(spec.marketId, 0).catch(() => undefined);
  const protocolName = live?.market?.protocol ?? spec.marketLabel ?? target.label;

  const position = await readPosition(
    createPublicClient({ chain: CHAINS[destinationChainId], transport: http() }),
    target,
    destinationToken.address as `0x${string}`,
    signer.address,
    protocolName,
    spec.marketId,
  );

  return advance(
    id,
    "done",
    { position },
    position ? `Position re-read: ${position.amount} ${position.symbol}.` : "Position re-read returned nothing.",
  );
}

function trails(): TrailsApi {
  const apiKey = process.env.NEXT_PUBLIC_TRAILS_API_KEY;
  if (!apiKey) throw new Error("NEXT_PUBLIC_TRAILS_API_KEY is not configured");
  return new TrailsApi(apiKey);
}

/**
 * Runs an intent end to end. Every stage transition is written to the store so the
 * /run/[id] page and the polling agent both see progress live. Never throws —
 * failures are recorded on the record itself, because a thrown error in a detached
 * async call would otherwise leave the intent stuck at its last stage forever.
 */
export async function execute(id: string, spec: IntentSpec): Promise<void> {
  try {
    const signer = resolveSigner();
    const api = trails();

    const originChainId = chainIdFor(spec.originChain);
    const destinationChainId = chainIdFor(spec.destinationChain);
    if (!originChainId || !destinationChainId) throw new Error("Unsupported chain in intent spec");

    const originChain = CHAINS[originChainId];
    if (!originChain) throw new Error(`No viem chain config for chain ${originChainId}`);

    const originToken = resolveToken(originChainId, spec.originToken);
    const destinationToken = resolveToken(destinationChainId, spec.destinationToken);
    const amount = parseUnits(spec.originAmount, originToken.decimals);

    // Resolve the deposit target before quoting. When the agent supplied a marketId
    // we derive the contract ourselves (see lib/vaultAdapters.ts) rather than trusting
    // the spec's destinationAddress — that field is agent-supplied and is exactly the
    // one a misparse would corrupt. With no marketId this is a plain bridge to the
    // given address and no destination call is attached.
    // Vault deposits are quoted EXACT_OUTPUT so the amount landing on the destination
    // is known exactly at encode time, and the deposit call can name that number
    // literally. The placeholder-sentinel approach does NOT work here — the REST
    // client has no hydrate step, so the sentinel reaches the contract unsubstituted
    // and reverts (see lib/vaultAdapters.ts).
    let target: DepositTarget | undefined;
    let vaultAmount: bigint | undefined;
    if (spec.marketId) {
      if (!spec.vaultAmount) {
        throw new Error("vaultAmount is required for a vault deposit (amount landing in the vault).");
      }

      // Any vault Trails lists is permitted; an address the agent invented is not.
      // Checked before quoting so a bad market costs nothing.
      const check = await validateMarket(spec.marketId, limits().minTvlUsd);
      if (!check.ok) {
        advance(id, "blocked", { error: check.reason }, `Blocked: ${check.reason}`);
        return;
      }
      vaultAmount = parseUnits(spec.vaultAmount, destinationToken.decimals);
      target = buildDepositTarget(
        spec.marketId,
        destinationToken.address as `0x${string}`,
        signer.address,
        vaultAmount,
      );
    }
    // Ask the vault whether it will take the deposit, before spending a quote on it.
    // Trails reports status.enter: true even for vaults sitting at their supply cap.
    if (target && vaultAmount !== undefined) {
      const capacityError = await checkVaultCapacity(
        createPublicClient({ chain: CHAINS[destinationChainId], transport: http() }),
        target,
        signer.address,
        vaultAmount,
      );
      if (capacityError) {
        advance(id, "blocked", { error: capacityError }, `Blocked: ${capacityError}`);
        return;
      }
    }

    const effectiveDestination = target?.toAddress ?? spec.destinationAddress;

    advance(
      id,
      "quoting",
      { ownerAddress: signer.address },
      `Quoting ${spec.originAmount} ${spec.originToken} on ${spec.originChain} → ${target?.label ?? "wallet"} on ${spec.destinationChain}`,
    );

    const { intent } = await api.quoteIntent({
      ownerAddress: signer.address,
      originChainId,
      originTokenAddress: originToken.address,
      destinationChainId,
      destinationTokenAddress: destinationToken.address,
      destinationToAddress: effectiveDestination,
      ...(target && vaultAmount !== undefined
        ? {
            destinationApproveAddress: target.approveAddress,
            destinationCallData: target.callData,
            destinationTokenAmount: vaultAmount,
            tradeType: TradeType.EXACT_OUTPUT,
          }
        : { originTokenAmount: amount, tradeType: TradeType.EXACT_INPUT }),
    });

    // The deposit call names an exact amount, so anything less arriving reverts it —
    // and a revert costs a full bridge round-trip in fees. Refuse before committing
    // rather than discovering it on-chain.
    if (vaultAmount !== undefined) {
      const guaranteed = BigInt(intent.quote?.toAmountMin ?? 0n);
      if (guaranteed < vaultAmount) {
        advance(
          id,
          "blocked",
          { error: `Quote guarantees only ${guaranteed} to the destination but the deposit call requires ${vaultAmount}.` },
          "Refused: guaranteed destination amount is below the encoded deposit amount, which would revert.",
        );
        return;
      }
    }

    const usd = Number(intent.quote?.fromAmountUsd ?? NaN);
    const estimatedUsd = Number.isFinite(usd) ? usd : undefined;

    // Guardrails run here, not earlier: the quote is the first point at which the
    // intent's real dollar value is known. The allowlist is checked against the
    // resolved destination, not the spec's, so an adapter can't route around it.
    const verdict = checkGuardrails({ ...spec, destinationAddress: effectiveDestination }, estimatedUsd);
    if (!verdict.allowed) {
      advance(id, "blocked", { estimatedUsd, error: verdict.reason }, `Blocked by guardrails: ${verdict.reason}`);
      return;
    }

    const outUsd = Number(intent.quote?.toAmountUsd ?? NaN);
    advance(
      id,
      "committing",
      { estimatedUsd },
      `Quote: ~$${estimatedUsd?.toFixed(2)} in → ~$${Number.isFinite(outUsd) ? outUsd.toFixed(2) : "?"} out, ~${intent.quote?.estimatedDuration ?? "?"}s`,
    );

    const { intentId } = await api.commitIntent({ intent });

    const deposit = intent.depositTransaction;
    const publicClient = createPublicClient({ chain: originChain, transport: http() });

    advance(
      id,
      "depositing",
      { intentId },
      signer.kind === "zerion"
        ? `Sending ${spec.originAmount} ${spec.originToken} on ${spec.originChain} via Zerion agent token (wallet "${signer.wallet}")`
        : `Sending deposit on ${spec.originChain} to ${deposit.to}`,
    );

    let depositTxHash: `0x${string}`;
    if (signer.kind === "zerion") {
      // Trails' ERC-20 deposit is a plain transfer to the intent address, which is
      // exactly what `zerion send` performs — so the agent token can broadcast it
      // and no private key is needed anywhere in this process.
      // Pass the contract ADDRESS rather than the symbol: the CLI's resolveToken
      // accepts addresses and reads decimals from the API, which sidesteps symbol
      // collisions (its built-in table maps "USDC" to the *Ethereum* address, and
      // has no entry for USDC.e at all).
      //
      // Amount comes from the quote, not spec.originAmount — under EXACT_OUTPUT the
      // origin amount is computed by Trails, not supplied by us.
      depositTxHash = await sendViaZerion(
        signer,
        spec.originChain,
        originToken.address,
        formatUnits(BigInt(deposit.amount), originToken.decimals),
        deposit.toAddress,
        deposit.data ?? "",
      );
    } else {
      const walletClient = createWalletClient({
        account: signer.account,
        chain: originChain,
        transport: http(),
      });
      depositTxHash = await walletClient.sendTransaction({
        to: deposit.to as `0x${string}`,
        data: (deposit.data || "0x") as `0x${string}`,
        value: BigInt(deposit.value ?? 0n),
      });
    }

    await publicClient.waitForTransactionReceipt({ hash: depositTxHash });
    await api.executeIntent({ intentId, depositTransactionHash: depositTxHash });

    advance(id, "settling", { depositTxHash }, `Deposit confirmed (${depositTxHash}). Waiting for Trails to settle.`);

    // Bridge + destination deposit typically settles in 1-5 min. Bound the wait so a
    // stalled route surfaces as an explicit timeout instead of polling forever.
    const deadline = Date.now() + 10 * 60 * 1000;
    while (Date.now() < deadline) {
      const { intentReceipt, done } = await api.waitIntentReceipt({ intentId });
      if (done && intentReceipt) {
        // Cross-chain runs have a destination transaction. Same-chain runs don't —
        // the router performs the vault call inside the origin transaction, so that
        // is the one worth showing. Fall back accordingly, never to the deposit tx
        // (that's just the user's own funding transfer).
        const settlementTxHash =
          intentReceipt.destinationTransaction?.txnHash ??
          (intentReceipt.originTransaction?.txnHash !== depositTxHash
            ? intentReceipt.originTransaction?.txnHash
            : undefined);
        const settlementChain =
          intentReceipt.destinationTransaction?.txnHash ? spec.destinationChain : spec.originChain;

        if (intentReceipt.status === "SUCCEEDED") {
          const position = target
            ? await readPosition(
                // MUST be a destination-chain client. `publicClient` above is bound to
                // the ORIGIN chain (it waits on the deposit receipt there), and the
                // receipt token lives on the destination. Using it made cross-chain
                // runs silently report no position — same-chain runs only worked
                // because origin and destination happened to be the same chain.
                createPublicClient({ chain: CHAINS[destinationChainId], transport: http() }),
                target,
                destinationToken.address as `0x${string}`,
                signer.address,
                spec.marketLabel ?? target.label,
                spec.marketId,
              )
            : undefined;
          advance(
            id,
            "done",
            { settlementTxHash, settlementChain, position },
            position
              ? `Deposited. You now hold ${position.amount} ${position.symbol} in ${position.protocol}.`
              : `Settled on ${spec.destinationChain}.`,
          );
        } else {
          advance(
            id,
            "failed",
            { settlementTxHash, settlementChain, error: intentReceipt.originTransaction?.statusReason ?? intentReceipt.status },
            `Trails reported ${intentReceipt.status}.`,
          );
        }
        return;
      }
    }

    advance(id, "failed", { error: "Timed out after 10 minutes waiting for settlement" }, "Settlement timed out. Funds may still land — check Trails' dashboard.");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    advance(id, "failed", { error: message }, `Execution error: ${message}`);
  }
}

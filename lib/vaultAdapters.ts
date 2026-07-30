import { encodeFunctionData, type Address } from "viem";

// Why adapters exist.
//
// Trails' yieldGetMarkets() returns a marketId, a deposit token, and a receipt token —
// but no contract to call. The composable-actions path (`lend({ marketId })` from the
// root "0xtrails" package) resolves that internally, but that package is "use client"
// and cannot be imported server-side (same constraint noted in lib/trailsMarkets.ts).
//
// So for unattended server-side execution we encode the deposit call ourselves. That
// means one adapter per protocol, and an explicit refusal for anything we haven't
// written an adapter for. Guessing a deposit target would be the single worst failure
// mode in this app: funds land somewhere irrecoverable.

/**
 * DO NOT USE on the @0xtrails/api path.
 *
 * This sentinel is only substituted by the client-side "0xtrails" SDK's hydrate
 * machinery (createHydratePayload / encodeMulticallHydrateExecute). The bare REST
 * client has no hydrate code at all — grep the package and you get zero hits — so
 * calldata containing this value is forwarded to the destination contract verbatim
 * and reverts as a nonsensically large amount.
 *
 * Learned the expensive way: intent 0xecee3a3a… reverted with "call reverted: refund
 * triggered on destination" for exactly this reason. Kept here only so the constant
 * is recognisable if it turns up in old code.
 *
 * Use EXACT_OUTPUT with a concrete amount instead — see buildDepositTarget below.
 */
export const TRAILS_HYDRATE_PLACEHOLDER_AMOUNT_DO_NOT_USE =
  114316045351081986197366228715807272115562181347258027827511447451103061843027n;

/**
 * Aave v3 Pool on Polygon. Not a remembered constant — derived on-chain from the
 * aToken Trails reports for its Aave markets (aToken.POOL()), and confirmed by
 * Pool.getReserveData(underlying).aTokenAddress round-tripping to the same aToken.
 */
export const AAVE_V3_POLYGON_POOL: Address = "0x794a61358D6845594F94dc1DB02A252b5b4814aD";

const AAVE_POOL_ABI = [
  {
    name: "supply",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "asset", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "onBehalfOf", type: "address" },
      { name: "referralCode", type: "uint16" },
    ],
    outputs: [],
  },
] as const;

const ERC4626_ABI = [
  {
    name: "deposit",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "assets", type: "uint256" },
      { name: "receiver", type: "address" },
    ],
    outputs: [{ name: "shares", type: "uint256" }],
  },
] as const;

export interface DepositTarget {
  /** Contract the bridged funds are sent to and called on. */
  toAddress: Address;
  /** Contract Trails should grant the ERC-20 allowance to (usually the same). */
  approveAddress: Address;
  callData: `0x${string}`;
  /** Human label for the run UI. */
  label: string;
  /**
   * How to find the receipt token that proves the deposit landed. For Aave the
   * aToken is only discoverable at runtime via Pool.getReserveData(asset); for
   * ERC-4626 the vault contract is itself the share token.
   */
  receipt: { kind: "aave-pool"; pool: Address } | { kind: "erc4626"; vault: Address };
}

/** Aave v3 Pool.getReserveData — used to find the aToken for a supplied asset. */
export const AAVE_RESERVE_DATA_ABI = [
  {
    name: "getReserveData",
    type: "function",
    stateMutability: "view",
    inputs: [{ type: "address" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "configuration", type: "tuple", components: [{ name: "data", type: "uint256" }] },
          { name: "liquidityIndex", type: "uint128" },
          { name: "currentLiquidityRate", type: "uint128" },
          { name: "variableBorrowIndex", type: "uint128" },
          { name: "currentVariableBorrowRate", type: "uint128" },
          { name: "currentStableBorrowRate", type: "uint128" },
          { name: "lastUpdateTimestamp", type: "uint40" },
          { name: "id", type: "uint16" },
          { name: "aTokenAddress", type: "address" },
          { name: "stableDebtTokenAddress", type: "address" },
          { name: "variableDebtTokenAddress", type: "address" },
          { name: "interestRateStrategyAddress", type: "address" },
          { name: "accruedToTreasury", type: "uint128" },
          { name: "unbacked", type: "uint128" },
          { name: "isolationModeTotalDebt", type: "uint128" },
        ],
      },
    ],
  },
] as const;

/**
 * Builds the destination call for a market.
 *
 * @param marketId  Trails market id, e.g. "polygon-usdc.e-aave-v3-lending"
 * @param asset     Underlying token being deposited
 * @param beneficiary  Address that should end up owning the position
 * @param amount    EXACT amount, in the asset's base units, that will land on the
 *                  destination. The caller must quote with TradeType.EXACT_OUTPUT and
 *                  the same value, then confirm quote.toAmountMin >= amount before
 *                  committing — if less arrives than this call asks for, it reverts.
 */
export function buildDepositTarget(
  marketId: string,
  asset: Address,
  beneficiary: Address,
  amount: bigint,
): DepositTarget {
  const id = marketId.toLowerCase();
  if (amount <= 0n) throw new Error("Deposit amount must be positive.");

  if (id.includes("aave")) {
    if (!id.startsWith("polygon-")) {
      throw new Error(`Aave adapter is Polygon-only; refusing market "${marketId}".`);
    }
    return {
      toAddress: AAVE_V3_POLYGON_POOL,
      approveAddress: AAVE_V3_POLYGON_POOL,
      callData: encodeFunctionData({
        abi: AAVE_POOL_ABI,
        functionName: "supply",
        args: [asset, amount, beneficiary, 0],
      }),
      label: "Aave v3",
      receipt: { kind: "aave-pool", pool: AAVE_V3_POLYGON_POOL },
    };
  }

  // Trails encodes the vault's own address inside its market ids, e.g.
  // "polygon-usdc-steakusdc-0x390cec…26739-4626-vault" or
  // "polygon-yearn-v3-0xb14039…0Eb4f1". That address is the vault contract itself, so
  // it can be used directly — extraction from the id, not inference about an unknown
  // protocol.
  //
  // Matched against an explicit list of families known to implement ERC-4626 rather
  // than "any id containing an address": an unrecognised protocol must still be
  // refused, since a deposit() with the wrong shape reverts and costs a round trip.
  // Yearn v3 confirmed on-chain (asset()/decimals()/maxDeposit()/previewDeposit() all
  // respond on 0xb1403908…0Eb4f1, symbol ysUSDC).
  const ERC4626_FAMILIES = [/-4626-vault$/, /^polygon-yearn-v3-/];
  const addressInId = id.match(/(0x[a-f0-9]{40})/);
  if (addressInId && ERC4626_FAMILIES.some((re) => re.test(id))) {
    return buildErc4626Target(addressInId[1] as Address, beneficiary, amount);
  }

  throw new Error(
    `No deposit adapter for market "${marketId}". Supported: Aave v3 on Polygon, and ERC-4626 vault markets. ` +
      `Refusing to guess a deposit target.`,
  );
}

/**
 * Deep link into the protocol's own app for independent verification.
 *
 * Only returns a link for protocols whose URL scheme is known. Everything else gets
 * `undefined` and the UI falls back to the block explorer, which always works — a
 * "verify" button leading to a 404 is worse than no button.
 *
 * Worth knowing when verifying Morpho specifically: Trails' advertised APY and Morpho's
 * own `netApy` can differ sharply, and some vaults Trails offers are `listed: false` in
 * Morpho's app. Cross-checking here is the point, not a formality.
 */
export function buildVerifyLink(
  protocol: string,
  marketId: string | undefined,
): { url: string; label: string } | undefined {
  const p = protocol.toLowerCase();
  const vault = marketId?.toLowerCase().match(/(0x[a-f0-9]{40})/)?.[1];

  if (p.includes("morpho") && vault) {
    return { url: `https://app.morpho.org/polygon/vault/${vault}`, label: "Verify on Morpho" };
  }
  if (p.includes("aave")) {
    return { url: "https://app.aave.com/?marketName=proto_polygon_v3", label: "Verify on Aave" };
  }
  if (p.includes("fluid")) {
    // Chain-scoped lending page rather than a per-vault deep link: Fluid's app is an
    // SPA that answers 200 for every path, so a vault-level URL could not be verified.
    return { url: "https://fluid.io/lending/137", label: "Verify on Fluid" };
  }
  if (p.includes("yearn")) {
    return { url: "https://yearn.fi", label: "Verify on Yearn" };
  }
  return undefined;
}

/** Escape hatch for a known-good ERC-4626 vault the caller specifies by address. */
export function buildErc4626Target(vault: Address, beneficiary: Address, amount: bigint): DepositTarget {
  return {
    toAddress: vault,
    approveAddress: vault,
    callData: encodeFunctionData({
      abi: ERC4626_ABI,
      functionName: "deposit",
      args: [amount, beneficiary],
    }),
    label: "ERC-4626 vault",
    receipt: { kind: "erc4626", vault },
  };
}

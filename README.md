# Trails Deposit — Zerion + Trails

Paste any wallet address or ENS name to see its portfolio, positions, and PnL (via the Zerion API), then use an
embedded Trails widget to bridge tokens from any chain and deposit into a DeFi vault (Aave/Morpho/Yearn/Compound)
on Polygon — in one intent.

**Two different trust models in one app — read this before deploying:**
- **Wallet lookup (portfolio, positions, PnL) is read-only.** Same as checking any public address — this app never
  signs, swaps, bridges, or holds a private key for the *searched* wallet.
- **The vault deposit widget is execute-capable, by design.** It connects the *visitor's own* wallet directly in
  the browser via Trails, and can submit a real, signed bridge + vault deposit transaction. It's gated behind an
  explicit "Show vault deposit widget" click and a persistent warning banner, but it is not a preview or a
  generated link like a typical read-only demo — funds can actually move. This is intentional, not an oversight.

Note also that the wallet you search (to view its portfolio) and the wallet that connects to the Trails widget are
independent — searching an address doesn't connect it, and nothing about a searched wallet's balance is fed into
the deposit widget.

## Agent-executed deposits (unattended)

Beyond the manual widget, this app can execute a deposit end-to-end from a
natural-language instruction, with no human signature. You describe the intent in an
agent session; the app quotes, checks guardrails, signs, broadcasts, and the dashboard
narrates every stage live.

```
you: "stake into a yield vault on Polygon from any chain"
  -> resolve a live Trails vault (validated against the market list)
  -> quote EXACT_OUTPUT so the deposit amount is exact
  -> guardrails: spend caps, chain allowlist, TVL floor, vault capacity
  -> sign via the Zerion agent token, broadcast, poll to settlement
  -> read the receipt-token balance back on-chain
```

### Signing

Signing goes through a **Zerion agent token**, not a raw private key: `zerion send`
broadcasts the origin transfer and the key never leaves Zerion's encrypted store. A
`AGENT_PRIVATE_KEY` path exists as an alternative but is not required and is not
recommended.

Consequence of that choice: **ERC-20 origins only.** A native-token origin produces a
bare value transfer with empty calldata, which a `deny-transfers` wallet policy blocks.

### Guardrails

All enforced server-side in `lib/guardrails.ts` and `lib/executor.ts`, before anything
is committed or broadcast:

| Guardrail | Default |
|---|---|
| Per-intent spend cap | `$5` |
| Rolling 24h spend cap | `$25` |
| Origin / destination chains | allowlisted |
| Vault TVL floor | `$10,000` |
| Vault must be a live Trails market | `validateMarket()` |
| Vault must accept the deposit | `maxDeposit()` pre-check |
| Guaranteed output >= encoded amount | `toAmountMin` check |

The destination is **derived** from the market id, never taken from the agent-supplied
`destinationAddress` — that is the field a misparse would corrupt.

### Two notes learned the hard way

- `TRAILS_HYDRATE_PLACEHOLDER_AMOUNT` is only substituted by the client-side `0xtrails`
  SDK. On the `@0xtrails/api` REST path it reaches the contract verbatim and reverts.
  Vault deposits therefore quote `EXACT_OUTPUT` with a literal amount.
- Trails' advertised APY can disagree sharply with a protocol's own figure, and
  `status.enter: true` does not mean the vault will accept a deposit. Cross-check.

## Setup

```bash
npm install
cp .env.example .env.local   # fill in the keys, see comments in that file
npm run dev
```

`.env.example` documents every variable, including which keys are publishable and which
are secret. `AGENT_*` variables are what enable unattended execution — leaving
`AGENT_ZERION_WALLET` unset keeps the execute route disabled (`501`).

## How it works

- `POST /api/wallet` — resolves the input (address or ENS) and returns portfolio + positions + wallet-level PnL +
  per-asset PnL breakdown from Zerion. Rate-limited per IP (`lib/rateLimit.ts`).
- `components/VaultDepositWidget.tsx` — client-only, embeds Trails' `<Earn>` widget (`0xtrails/widget`) scoped to
  Polygon deposits. No server route is involved: Trails' SDK handles quoting, bridging, and the vault deposit call
  entirely in the browser once the visitor connects their own wallet. This is the one place in the app that
  doesn't go through a server-mediated, read-only path — see the warning banner in that component.
- Trails' widget picks the destination vault/protocol itself (Aave/Morpho/Yearn/Compound, whatever it currently
  supports) — this app doesn't hardcode or curate a vault list, since that would drift from what Trails actually
  offers at runtime.

## Deploying

```bash
npx vercel        # preview deploy
npx vercel env add ZERION_API_KEY
npx vercel env add NEXT_PUBLIC_TRAILS_API_KEY
npx vercel --prod # promote to production
```

## Known v1 limitations

- No wallet-connect for the *lookup* form — read-only by design, address/ENS entry only. (The vault deposit
  widget has its own, separate wallet connection, handled entirely by Trails.)
- Single server-side Zerion API key shared by all visitors — see "Before sharing the link publicly" below.
- The per-IP rate limit on `/api/wallet` (`lib/rateLimit.ts`) is in-memory and best-effort only — on serverless
  platforms like Vercel it doesn't share state across instances, so it slows down casual reuse but isn't a hard
  guarantee.
- No server-side record of executed vault deposits — this app never sees the outcome beyond the widget's
  `onEarnSuccess`/`onEarnError` callbacks. Trails' own dashboard is the source of truth for transaction history.
- No custom/arbitrary ERC-4626 vault support — only whatever protocols Trails' `Earn` widget natively supports.

## Before sharing the link publicly

The wallet lookup uses **your** Zerion API key for every visitor — there's no per-visitor auth. If you're going to
share this beyond yourself, keep an eye on usage and consider Zerion's own rate/spend controls if it gets hit
harder than expected.

The Trails key is different: it's intentionally public (`NEXT_PUBLIC_TRAILS_API_KEY`) and doesn't grant access to
funds — every transaction requires the visitor's own wallet signature. Sharing the link doesn't expose you to
Trails-side cost the way a server-side AI or data key would.

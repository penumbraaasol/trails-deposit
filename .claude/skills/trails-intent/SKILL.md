---
name: trails-intent
description: Execute a DeFi vault deposit on Polygon from a natural-language instruction, unattended — parse the sentence, resolve a live Trails vault, sign via the Zerion agent token, and report the outcome with on-chain verification. The local dashboard at localhost:3000 narrates it live. Use whenever the user describes depositing, staking, bridging, or earning yield in prose, e.g. "put my tokens to work on Polygon", "stake into a yield vault on Polygon from any chain", "deposit 1 USDC into the best vault", "bridge USDC from Base and deposit into Aave", "earn yield on my Polygon USDC". Moves real funds within configured spend caps. Requires the trails-deposit dev server running.
---

# Trails intent → unattended execution

Turns a sentence into a real, executed cross-chain deposit. The app signs on the
user's behalf; the user watches the home page and does nothing.

Signing goes through the **Zerion agent token** (`AGENT_ZERION_WALLET`), not a raw
private key — `zerion send` broadcasts the origin transfer and no wallet passphrase is
involved. Zerion's policy engine stays in the path, so a policy denial is a real
possible outcome; report it rather than routing around it.

**This moves real money with no human signature.** Before the first run in a session,
confirm the user means it. After that, within the configured caps, proceed without
re-asking each time — the caps are the standing authorization.

## 0. Preflight

```bash
curl -s http://localhost:3000/api/intent | head -40
```

Returns `{ intents, limits, spentLast24h }`. If it fails, the dev server isn't up:
`npm run dev` from the project root.

Note the port — the dev server runs on **3000** unless that port is taken. Confirm before
assuming.

If no signer is configured the execute step returns **501**. Say so plainly and point
at `.env.example`; do not try to work around it.

The agent token must be **active for this wallet**, or `zerion send` fails at the
deposit stage:

```bash
zerion agent list-tokens   # confirm the token for your wallet shows "active": true
zerion agent use-token --wallet "$AGENT_ZERION_WALLET"
```

**ERC-20 origins only.** The wallet's `deny-transfers` policy blocks bare native
transfers (value > 0, empty calldata), which is exactly what a native-token origin
produces. Use USDC/USDT/etc. as `originToken` — the executor fails fast with a clear
message otherwise.

## 1. Parse the sentence into an IntentSpec

| Field | Meaning | Notes |
|---|---|---|
| `prompt` | the user's sentence, verbatim | shown on the run page |
| `originChain` | source chain | `ethereum`, `base`, `arbitrum`, `polygon` |
| `originToken` | symbol or 0x address | `ETH`, `USDC`, `USDC.e`, … |
| `originAmount` | human units, e.g. `"0.01"` | plain bridges only; **ignored** when `marketId` is set |
| `vaultAmount` | amount landing IN the vault | **required** with `marketId`, destination-token units |
| `destinationChain` | `polygon` | only Polygon is wired up |
| `destinationToken` | token the vault accepts | |
| `destinationAddress` | fallback target | **ignored when `marketId` is set** |
| `marketId` | Trails market id | drives the deposit adapter — see below |
| `marketLabel`/`apy` | display only | from step 2 |

**`marketId` is the field that matters.** When it's set, `lib/vaultAdapters.ts`
derives the real contract to call (Aave v3 Pool, or the ERC-4626 vault address
embedded in the market id) and encodes the deposit calldata server-side.
`destinationAddress` is then ignored — deliberately, since it's the field a misparse
would corrupt. Guardrails check the *derived* address, not the supplied one.

Omit `marketId` only for a plain bridge to a wallet address, with no vault deposit.

**Vault deposits are quoted `EXACT_OUTPUT`.** You state `vaultAmount` — what must land
in the vault — and Trails computes how much origin token that costs. The deposit call
encodes that number literally, because the amount-placeholder sentinel is only
substituted by the client-side SDK and reverts on this path. The executor refuses to
commit if the quote's guaranteed minimum falls below `vaultAmount`.

Practical consequence: **the origin wallet spends more than `vaultAmount`** — around
0.6% same-chain, ~4% cross-chain. Check the balance covers it.

Supported adapters: **Aave v3** (`*-aave-v3-lending`), **ERC-4626 vaults**
(`*-0x<addr>-4626-vault`), and **Yearn v3** (`polygon-yearn-v3-0x<addr>`). Anything else
is refused rather than guessed — report that refusal instead of substituting a different
vault.

**Any vault Trails lists is permitted.** The executor validates `marketId` against the
live market list before quoting (`validateMarket`), so you can choose freely on APY —
but a market that isn't listed, isn't accepting deposits, or sits below
`AGENT_MIN_TVL_USD` (default $10k) is blocked server-side. Roughly 25 of the ~88 Polygon
markets clear that floor.

### "from any chain" — choosing the origin yourself

When the user doesn't name a source ("stake into a yield vault on Polygon from any
chain"), don't default to Ethereum. Look at what the signer actually holds:

```bash
zerion positions <signer-address> --positions simple --chain <chain>
```

**Use `--positions simple`, not `--positions all`.** The `all` view includes DeFi
positions — tokens already deposited inside a protocol — which are NOT spendable wallet
balances. Reading `all` once produced a quote against 0.0047 WETH that turned out to be
0 on-chain, and the run failed at the deposit step. When in doubt, check the ERC-20
`balanceOf` directly before quoting.

Pick the origin by **net cost, not raw balance**:

- A **Polygon-native** balance needs no bridge at all — set `originChain: polygon`.
  Cheapest by far, and still satisfies "from any chain."
- **Base / Arbitrum** balances bridge for cents.
- **Ethereum mainnet** costs several dollars in gas alone. On a $5 test intent that
  can exceed the amount being moved. Choose it only if nothing else is available, and
  say why.

State which chain you picked and what it will cost before executing.

### Amounts

**Never guess an amount.** If the sentence has no amount ("deposit my ETH"), ask —
amount and destination are the two fields where a wrong guess is unrecoverable.

For test runs keep it at **$1–3 of value**. Caps default to $5/intent and $25/day, so
anything larger is refused anyway. Convert to token units yourself (e.g. ~$2 of USDC.e
= `"2"`, ~$2 of ETH ≈ `"0.001"`) and sanity-check against the live price in the
portfolio output rather than assuming.

Expect meaningful slippage at these sizes — a 0.005 ETH bridge quoted 5% drag. That's
expected at demo amounts; mention it rather than treating it as a failure.

## 2. Resolve a real vault

```bash
curl -s -X POST http://localhost:3000/api/vault-suggestions \
  -H 'Content-Type: application/json' \
  -d '{"symbols":["USDC"]}'
```

Match on `protocol` when the user named one ("Aave"). Prefer the highest `apy` among
matches. Use the market's `id` as `marketId` and its `tokenAddress` as
`destinationToken` — the deposit contract is derived from those, not passed in.

Prefer the highest APY among markets with real TVL. The $10k floor is enforced
server-side, so a low-TVL pick is refused rather than silently executed — but choosing
one wastes a round trip, so filter on `tvlUsd` yourself too.

If the response comes back with `fallback: true`, the list is generic top-APY, not
matched to the request — tell the user rather than silently depositing somewhere they
didn't ask for.

## 3. Create, then execute

```bash
# Create — returns { intent: { id, … } }
curl -s -X POST http://localhost:3000/api/intent \
  -H 'Content-Type: application/json' \
  -d '{ … IntentSpec … }'

# Execute. Requires the shared secret — the route fails closed without it.
# 202 = started, 401 = bad/missing secret, 409 = already run, 500 = secret unset,
# 501 = no signer configured.
curl -s -X POST http://localhost:3000/api/intent/<id>/execute \
  -H "x-agent-secret: $(grep '^AGENT_EXECUTE_SECRET=' .env.local | cut -d= -f2-)"
```

### ALWAYS open the dashboard first

**Before creating the intent, run this — every time, without being asked:**

```bash
open http://localhost:3000/
```

Watching the run live on the dashboard is the entire point of this app. Do not assume a
tab is already open or still healthy: the dev server gets restarted, tabs get closed,
and a stale tab shows nothing. Opening focuses the existing tab if there is one, so it
is safe to call on every run.

Order matters: **open, then create, then execute** — so the user sees the run from
`queued` rather than joining halfway.

There is no separate run page. `AgentRunPanel` on the home page polls for the newest
intent and takes over the top of the page by itself, following the run to completion.
Once open, don't reopen mid-run; the page updates itself.

## 4. Poll to completion

```bash
for i in $(seq 1 60); do
  s=$(curl -s http://localhost:3000/api/intent/<id>)
  echo "$s" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["intent"]["stage"])'
  echo "$s" | grep -q '"terminal":true' && break
  sleep 10
done
```

Stages: `queued → quoting → committing → depositing → settling → done`, plus
`failed` and `blocked`. Settlement typically takes 1–5 minutes.

`blocked` means guardrails refused it — report the `error` verbatim and do **not**
retry by editing caps unless the user asks. That's the mechanism working.

## 5. Report

State: final stage, USD in/out, both tx hashes, and the vault. Then verify
independently rather than trusting the app's own record:

```bash
zerion analyze <signer-address> --chain polygon --positions defi
```

If the position doesn't show up, say so — Trails reporting `SUCCEEDED` and the
position being visible are two different claims.

## Failure modes worth naming

- **Small amounts are eaten by fees.** A 0.005 ETH mainnet bridge showed ~8% price
  impact. Below ~$25, mention the drag before executing.
- **Mainnet gas.** An Ethereum-origin intent needs gas on top of the amount. Check the
  signer holds enough ETH beyond the deposit.
- **`quote_expired` / `intent_expired`.** Quotes last ~5 min, commits ~10. On expiry,
  create a *new* intent — never re-POST execute on the old one.
- **Timeout at `settling`.** After 10 min the executor gives up, but funds may still
  land. Direct the user to Trails' dashboard; don't re-run.

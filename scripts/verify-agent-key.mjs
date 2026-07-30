// Confirms AGENT_PRIVATE_KEY is set correctly WITHOUT printing the key.
// Derives the address it controls and checks it against AGENT_OWNER_ADDRESS.
//
//   node scripts/verify-agent-key.mjs
//
// Safe to run and safe to share the output of.
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";

let env;
try {
  env = Object.fromEntries(
    readFileSync(new URL("../.env.local", import.meta.url), "utf8")
      .split("\n")
      .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
      }),
  );
} catch {
  console.error("✗ Could not read .env.local");
  process.exit(1);
}

// Declared after `env` is built, not before — no hardcoded personal address here.
const EXPECTED = process.env.AGENT_OWNER_ADDRESS ?? env.AGENT_OWNER_ADDRESS;
if (!EXPECTED) {
  console.error("✗ AGENT_OWNER_ADDRESS is not set; nothing to compare the derived address against.");
  process.exit(1);
}

const key = env.AGENT_PRIVATE_KEY;

if (!key) {
  console.error("✗ AGENT_PRIVATE_KEY is empty. Paste the key into .env.local and re-run.");
  process.exit(1);
}
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
  console.error(
    `✗ AGENT_PRIVATE_KEY is not a valid key: expected 0x + 64 hex chars, got ${key.length} chars.\n` +
      "  If you pasted a Zerion agent token by mistake, that won't work here — it needs the raw wallet key.",
  );
  process.exit(1);
}

let account;
try {
  account = privateKeyToAccount(key);
} catch (e) {
  console.error("✗ Key is well-formed but viem rejected it:", e.message);
  process.exit(1);
}

const match = account.address.toLowerCase() === EXPECTED.toLowerCase();
console.log(`  derived address: ${account.address}`);
console.log(`  expected:        ${EXPECTED}`);
console.log(match ? "\n✓ Match. The agent will sign as this wallet." : "\n✗ MISMATCH — this key controls a different wallet. Do not execute.");
process.exit(match ? 0 : 1);

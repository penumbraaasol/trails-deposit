import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { IntentRecord, IntentSpec, Stage } from "@/lib/agentIntent";

// File-backed rather than an in-memory Map (cf. lib/rateLimit.ts) on purpose: an
// intent can be mid-flight for several minutes while Trails settles, and a dev-server
// hot reload in that window would otherwise orphan a run that is *actually moving
// money*. On disk, the agent can still read the outcome even if the server restarts.
const STORE_PATH = join(process.cwd(), ".trails-intents.json");

type Store = Record<string, IntentRecord>;

function read(): Store {
  if (!existsSync(STORE_PATH)) return {};
  try {
    return JSON.parse(readFileSync(STORE_PATH, "utf8")) as Store;
  } catch {
    // A corrupt store must not take the app down, but we also must not silently
    // discard in-flight records — bail loudly rather than returning {}.
    throw new Error(`Intent store at ${STORE_PATH} is unreadable. Inspect or delete it.`);
  }
}

// Write to a temp file then rename: rename is atomic on POSIX, so a crash mid-write
// can't leave a half-written store that the next read would reject.
function write(store: Store): void {
  const tmp = `${STORE_PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  renameSync(tmp, STORE_PATH);
}

export function createIntent(spec: IntentSpec, estimatedUsd?: number): IntentRecord {
  const now = new Date().toISOString();
  const id = `i_${randomBytes(4).toString("hex")}`;
  const record: IntentRecord = {
    id,
    spec,
    stage: "queued",
    events: [{ stage: "queued", at: now, note: "Intent received from agent" }],
    estimatedUsd,
    createdAt: now,
    updatedAt: now,
  };
  const store = read();
  store[id] = record;
  write(store);
  return record;
}

export function getIntent(id: string): IntentRecord | undefined {
  return read()[id];
}

export function listIntents(): IntentRecord[] {
  return Object.values(read()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Removes an intent from the store. Only for tidying the dashboard — deleting a record
 * has no effect on anything on-chain, and a record that is still mid-flight is refused
 * so an in-progress run can't be orphaned while it's still writing stages.
 */
export function deleteIntent(id: string): { deleted: boolean; reason?: string } {
  const store = read();
  const record = store[id];
  if (!record) return { deleted: false, reason: `Unknown intent ${id}` };

  const inFlight = !["done", "failed", "blocked"].includes(record.stage);
  if (inFlight) {
    return { deleted: false, reason: `Intent ${id} is still at stage "${record.stage}"; wait for it to finish.` };
  }

  delete store[id];
  write(store);
  return { deleted: true };
}

/**
 * Advances an intent and appends to its event log. Re-reads from disk each call so
 * that concurrent writers (the executor's stage updates and an agent's poll) don't
 * clobber each other's fields.
 */
export function advance(
  id: string,
  stage: Stage,
  patch: Partial<Omit<IntentRecord, "id" | "spec" | "events" | "createdAt">> = {},
  note?: string,
): IntentRecord {
  const store = read();
  const record = store[id];
  if (!record) throw new Error(`Unknown intent ${id}`);

  const now = new Date().toISOString();
  const updated: IntentRecord = {
    ...record,
    ...patch,
    stage,
    events: [...record.events, { stage, at: now, note }],
    updatedAt: now,
  };
  store[id] = updated;
  write(store);
  return updated;
}

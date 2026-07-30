"use client";

import { useEffect, useRef, useState } from "react";
import type { IntentRecord, Stage } from "@/lib/agentIntent";
import { isTerminal } from "@/lib/agentIntent";
import AgentRunHistory from "@/components/AgentRunHistory";

// The demo surface. This sits on the home page and stays dormant until an agent
// creates an intent, at which point it takes over and narrates the execution. The
// user never clicks anything here — that's the whole point, so there are no buttons.

const FLOW: Stage[] = [
  "queued",
  "quoting",
  "committing",
  "depositing",
  "settling",
  "done",
];

const STAGE_LABELS: Record<Stage, string> = {
  queued: "Queued",
  quoting: "Quoting",
  committing: "Committing",
  depositing: "Depositing",
  settling: "Bridging",
  done: "Settled",
  failed: "Failed",
  blocked: "Blocked",
};

const EXPLORERS: Record<string, string> = {
  ethereum: "https://etherscan.io/tx/",
  polygon: "https://polygonscan.com/tx/",
  base: "https://basescan.org/tx/",
  arbitrum: "https://arbiscan.io/tx/",
  optimism: "https://optimistic.etherscan.io/tx/",
};

/** Idle poll is slower than the live one — this runs forever on an open tab. */
const IDLE_MS = 4000;
const LIVE_MS = 2000;

export default function AgentRunPanel() {
  // Holds the full list, not just the newest: the live panel renders records[0] and
  // AgentRunHistory renders all of them, off this one poll rather than a second loop.
  const [records, setRecords] = useState<IntentRecord[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);
  const announced = useRef<string | null>(null);

  const record = records[0] ?? null;
  const live = record !== null && !isTerminal(record.stage);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const res = await fetch("/api/intent", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as { intents: IntentRecord[] };
        if (cancelled) return;
        // The list is newest-first, so index 0 is always the run to feature —
        // including a brand-new one that supersedes a finished run still on screen.
        setRecords(json.intents ?? []);
      } catch {
        // Dev server restarting mid-run; keep the last known state and retry.
      }
    }

    poll();
    const timer = setInterval(poll, live ? LIVE_MS : IDLE_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [live]);

  // Scroll the run into view once per intent, so an agent kicking off a job pulls
  // the viewer's attention without yanking the page on every poll.
  useEffect(() => {
    if (!record || announced.current === record.id) return;
    announced.current = record.id;
    panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [record]);

  if (!record) return null;

  const failed = record.stage === "failed" || record.stage === "blocked";
  const currentIndex = FLOW.indexOf(record.stage);

  return (
    <div className="flex flex-col gap-6">
      <section
        ref={panelRef}
        className="rounded-card border border-border bg-surface-1 p-6 shadow-s"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {live && (
              <span
                className="h-2 w-2 animate-pulse rounded-full bg-primary"
                aria-hidden
              />
            )}
            <span className="card-title">
              {live
                ? "Agent executing"
                : failed
                  ? "Agent run halted"
                  : "Agent run complete"}
            </span>
          </div>
          <span
            className={`card-tag ${failed ? "bg-error/15 text-error" : "bg-primary/15 text-primary"}`}
          >
            {STAGE_LABELS[record.stage]}
          </span>
        </div>

        <p className="mt-3 text-lg leading-snug text-ink">
          &ldquo;{record.spec.prompt}&rdquo;
        </p>

        <ol className="mt-5 flex flex-wrap gap-2">
          {FLOW.map((stage, i) => {
            const reached = !failed && currentIndex >= i;
            const active = record.stage === stage;
            return (
              <li
                key={stage}
                className={`rounded-pill border px-3 py-1 text-xs font-semibold transition-colors ${
                  active
                    ? "border-primary bg-primary text-on-primary"
                    : reached
                      ? "border-primary/40 bg-primary/12 text-ink"
                      : "border-border bg-surface-2 text-ink-muted"
                }`}
              >
                {STAGE_LABELS[stage]}
              </li>
            );
          })}
        </ol>

        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="label-field">From</dt>
            <dd className="value-num">
              {record.spec.originAmount} {record.spec.originToken}
            </dd>
            <dd className="value-meta">on {record.spec.originChain}</dd>
          </div>
          <div>
            <dt className="label-field">Into</dt>
            <dd className="value-text">
              {record.spec.marketLabel ?? record.spec.destinationToken}
            </dd>
            <dd className="value-meta">
              on {record.spec.destinationChain}
            </dd>
          </div>
          <div>
            <dt className="label-field">APY</dt>
            <dd className="value-num">
              {record.spec.apy !== undefined
                ? `${record.spec.apy.toFixed(2)}%`
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="label-field">Value</dt>
            <dd className="value-num">
              {record.estimatedUsd !== undefined
                ? `~$${record.estimatedUsd.toFixed(2)}`
                : "—"}
            </dd>
          </div>
        </dl>

        {record.error && (
          <div className="mt-4 rounded-md border-l-4 border-error bg-error/10 px-4 py-3 text-sm text-ink">
            {record.error}
          </div>
        )}

        {record.position && (
          // Soft, fully-rounded card rather than the alert-style left rule: this is the
          // good news of the run, so it shouldn't borrow the visual language of a warning.
          <div className="mt-5 rounded-[22px] border border-primary/20 bg-primary/[0.07] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="card-title">
                Where the money is now
              </span>
              <span className="card-tag bg-primary/15 text-primary">
                {record.position.protocol} · {record.spec.destinationChain}
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-baseline gap-2">
              <span className="font-mono text-[34px] font-semibold tabular-nums leading-none tracking-tight text-ink">
                {record.position.amount}
              </span>
              <span className="value-text text-base text-primary">
                {record.position.symbol}
              </span>
            </div>

            <p className="card-body mt-3">
              This balance <em>is</em> the position — it grows as interest
              accrues.
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              {/* Protocol deep link, resolved server-side in buildVerifyLink so the
                  position can be checked against the protocol's own app rather than
                  this dashboard. Absent when the protocol's URL scheme isn't known —
                  the explorer link below always works. */}
              {record.position.verifyUrl && (
                <a href={record.position.verifyUrl} target="_blank" rel="noreferrer" className="btn">
                  {record.position.verifyLabel ?? "Verify in protocol app"}
                </a>
              )}
              <a
                href={`https://polygonscan.com/token/${record.position.tokenAddress}?a=${record.ownerAddress ?? ""}`}
                target="_blank"
                rel="noreferrer"
                className="btn"
              >
                View token balance
              </a>
            </div>
          </div>
        )}

        {(record.depositTxHash || record.settlementTxHash) && (
          <div className="mt-5 flex flex-col gap-2 text-sm">
            {/* Two transactions per intent: the wallet's own funding transfer, then the
              router's call that actually performs the deposit. The second is the one
              people look for and the one a wallet's history won't attribute to them. */}
            {record.depositTxHash && (
              <TxRow
                label="1. You funded the intent"
                chain={record.spec.originChain}
                hash={record.depositTxHash}
              />
            )}
            {record.settlementTxHash && (
              <TxRow
                label="2. Vault deposit executed"
                chain={record.settlementChain ?? record.spec.destinationChain}
                hash={record.settlementTxHash}
              />
            )}
          </div>
        )}

        <details className="mt-5">
          <summary className="card-title cursor-pointer hover:text-primary">
            Timeline ({record.events.length})
          </summary>
          <ul className="mt-3 flex flex-col gap-2">
            {record.events.map((event, i) => (
              <li key={`${event.at}-${i}`} className="flex gap-3 text-xs">
                <span className="shrink-0 font-mono tabular-nums text-ink-muted">
                  {new Date(event.at).toLocaleTimeString()}
                </span>
                <span className="leading-relaxed text-ink-muted">
                  <span className="font-semibold text-ink">
                    {STAGE_LABELS[event.stage]}
                  </span>
                  {event.note ? ` — ${event.note}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      </section>

      <AgentRunHistory records={records} />
    </div>
  );
}

function TxRow({
  label,
  chain,
  hash,
}: {
  label: string;
  chain: string;
  hash: string;
}) {
  const base = EXPLORERS[chain.toLowerCase()];
  return (
    <div className="flex flex-wrap items-baseline gap-2">
      <span className="label-field">{label}</span>
      {base ? (
        <a
          href={`${base}${hash}`}
          target="_blank"
          rel="noreferrer"
          className="break-all font-mono text-xs text-primary underline"
        >
          {hash}
        </a>
      ) : (
        <span className="break-all font-mono text-xs text-ink">{hash}</span>
      )}
    </div>
  );
}

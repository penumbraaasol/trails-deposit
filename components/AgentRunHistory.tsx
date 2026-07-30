"use client";

import type { IntentRecord, Stage } from "@/lib/agentIntent";

// Presentational only — AgentRunPanel already polls /api/intent, so this takes the
// list it fetched rather than opening a second polling loop against the same endpoint.

const EXPLORERS: Record<string, string> = {
  ethereum: "https://etherscan.io/tx/",
  polygon: "https://polygonscan.com/tx/",
  base: "https://basescan.org/tx/",
  arbitrum: "https://arbiscan.io/tx/",
  optimism: "https://optimistic.etherscan.io/tx/",
};

const STAGE_STYLE: Record<Stage, { dot: string; label: string }> = {
  queued: { dot: "bg-ink-subdued", label: "Queued" },
  quoting: { dot: "bg-primary animate-pulse", label: "Quoting" },
  committing: { dot: "bg-primary animate-pulse", label: "Committing" },
  depositing: { dot: "bg-primary animate-pulse", label: "Depositing" },
  settling: { dot: "bg-primary animate-pulse", label: "Bridging" },
  done: { dot: "bg-primary", label: "Settled" },
  failed: { dot: "bg-error", label: "Failed" },
  blocked: { dot: "bg-warning", label: "Blocked" },
};

function amountOf(r: IntentRecord): string {
  // Vault deposits state the landing amount; plain bridges only have an origin amount.
  const amount = r.spec.vaultAmount ?? r.spec.originAmount;
  return `${amount} ${r.spec.destinationToken}`;
}

export default function AgentRunHistory({
  records,
}: {
  records: IntentRecord[];
}) {
  if (records.length === 0) return null;

  const settled = records.filter((r) => r.stage === "done");
  const totalUsd = settled.reduce((sum, r) => sum + (r.estimatedUsd ?? 0), 0);

  return (
    <section className="rounded-card border border-border bg-surface-1 shadow-s">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-6 py-4">
        <h2 className="card-title">Transaction history</h2>
        <span className="card-meta">
          {records.length} run{records.length === 1 ? "" : "s"}
          {settled.length > 0 &&
            ` · ${settled.length} settled · $${totalUsd.toFixed(2)} deployed`}
        </span>
      </header>

      <ul className="divide-y divide-border">
        {records.map((r) => {
          const style = STAGE_STYLE[r.stage];
          const depositBase = EXPLORERS[r.spec.originChain.toLowerCase()];
          const settleBase =
            EXPLORERS[
              (r.settlementChain ?? r.spec.destinationChain).toLowerCase()
            ];
          return (
            <li
              key={r.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-4"
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`}
                aria-hidden
              />

              <div className="min-w-[9rem] flex-1">
                <div className="value-num">{amountOf(r)}</div>
                <div className="value-meta">
                  {r.spec.originChain} →{" "}
                  {r.spec.marketLabel ?? r.spec.destinationChain}
                </div>
              </div>

              <div className="min-w-[5rem] text-right">
                <span
                  className={`card-tag ${
                    r.stage === "failed"
                      ? "bg-error/15 text-error"
                      : r.stage === "blocked"
                        ? "bg-warning/15 text-warning"
                        : "bg-primary/15 text-primary"
                  }`}
                >
                  {style.label}
                </span>
                <div className="card-meta mt-1">
                  {new Date(r.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
              </div>

              <div className="flex shrink-0 gap-2">
                {r.depositTxHash && depositBase && (
                  <a
                    href={`${depositBase}${r.depositTxHash}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Your funding transfer"
                    className="btn btn-sm font-mono"
                  >
                    fund
                  </a>
                )}
                {r.settlementTxHash && settleBase && (
                  <a
                    href={`${settleBase}${r.settlementTxHash}`}
                    target="_blank"
                    rel="noreferrer"
                    title="The transaction that performed the vault deposit"
                    className="btn btn-sm font-mono"
                  >
                    deposit
                  </a>
                )}
              </div>

              {r.position && (
                <div className="value-meta w-full">
                  holds{" "}
                  <span className="font-mono tabular-nums text-ink">
                    {r.position.amount} {r.position.symbol}
                  </span>
                </div>
              )}

              {r.error && (
                <div className="value-meta w-full text-error">{r.error}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

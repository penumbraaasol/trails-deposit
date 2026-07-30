"use client";

import { useState } from "react";
import { Earn } from "0xtrails/widget";
import { getTrailsApiKey } from "@/lib/trails";
import type { MarketSuggestion } from "@/lib/trailsMarkets";

type Status = { tone: "pending" | "success" | "error"; message: string } | null;

interface VaultDepositWidgetProps {
  /** A new object reference (even with identical values) re-expands and re-primes the widget. */
  selection?: MarketSuggestion | null;
}

// This is the one place in the app that doesn't go through a server route. Every other
// piece of data here (portfolio, positions, PnL, vault suggestions) is read-only and
// server-mediated. The Earn widget below runs entirely client-side: it connects the
// visitor's own wallet directly and can submit a real bridge + vault deposit
// transaction. Execution is still gated on the visitor's own wallet signature, which
// is where the confirmation now lives — the in-app warning banner was removed.
export default function VaultDepositWidget({ selection }: VaultDepositWidgetProps) {
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const apiKey = getTrailsApiKey();

  // Picking a specific suggestion is already an explicit expression of intent —
  // auto-reveal rather than making the user click "Show" again. Adjusted during
  // render (React's documented pattern for this), not in an effect.
  const [lastSelection, setLastSelection] = useState<MarketSuggestion | null | undefined>(undefined);
  if (selection && selection !== lastSelection) {
    setLastSelection(selection);
    setExpanded(true);
  }

  const destination = selection
    ? { defaultChain: "polygon" as const, defaultToken: selection.tokenAddress ?? selection.symbol, supportedChains: ["polygon"] }
    : { chain: "polygon" as const, supportedChains: ["polygon"] };

  return (
    <div id="vault-deposit-widget" className="rounded-card border border-border bg-surface-1 p-6 shadow-s">
      <div className="card-title mb-2">
        {selection ? `Deposit ${selection.symbol} on ${selection.protocol}` : "Deposit into a yield vault (Polygon)"}
      </div>
      <p className="card-body">
        Powered by Trails: bridges tokens from any chain and deposits into an Aave/Morpho/Yearn-style vault on
        Polygon in one step.
      </p>

      {!expanded && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="btn mt-4"
        >
          Show vault deposit widget
        </button>
      )}

      {expanded && !apiKey && (
        <div className="mt-4 rounded-md border-l-4 border-warning bg-warning/10 px-4 py-3 text-sm text-ink">
          NEXT_PUBLIC_TRAILS_API_KEY is not configured on this deployment, so the vault deposit widget can&apos;t
          load. Get a key at dashboard.trails.build and set it as an environment variable.
        </div>
      )}

      {expanded && apiKey && (
        <div className="mt-4">
          {status && (
            <div
              className={`mb-3 rounded-md border-l-4 px-4 py-3 text-sm text-ink ${
                status.tone === "success"
                  ? "border-success bg-success/10"
                  : status.tone === "error"
                    ? "border-error bg-error/10"
                    : "border-border bg-surface-2"
              }`}
            >
              {status.message}
            </div>
          )}
          <Earn
            key={selection?.id ?? "default"}
            apiKey={apiKey}
            to={destination}
            onEarnStart={() => setStatus({ tone: "pending", message: "Deposit in progress…" })}
            onEarnSuccess={() => setStatus({ tone: "success", message: "Vault deposit submitted." })}
            onEarnError={({ error }) =>
              setStatus({ tone: "error", message: error instanceof Error ? error.message : "Deposit failed." })
            }
          />
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import type { SimplePosition } from "@/lib/types";
import type { MarketSuggestion } from "@/lib/trailsMarkets";

interface VaultSuggestionsProps {
  positions: SimplePosition[];
  onSelect: (suggestion: MarketSuggestion) => void;
}

function usd(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function formatApy(apy: number | undefined): string {
  if (apy === undefined) return "—";
  // Trails reports rewardRate.total as a percentage figure already (e.g. 8.2 for 8.2%).
  return `${apy.toFixed(1)}%`;
}

export default function VaultSuggestions({ positions, onSelect }: VaultSuggestionsProps) {
  const [suggestions, setSuggestions] = useState<MarketSuggestion[] | null>(null);
  const [fallback, setFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const symbols = useMemo(
    () =>
      Array.from(
        new Set(
          positions
            .filter((p) => p.value > 1)
            .slice(0, 20)
            .map((p) => p.symbol),
        ),
      ),
    [positions],
  );

  useEffect(() => {
    if (symbols.length === 0) return;
    let cancelled = false;

    fetch("/api/vault-suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbols }),
    })
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json.error) {
          setError(json.error);
          return;
        }
        setError(null);
        setSuggestions(json.matched as MarketSuggestion[]);
        setFallback(Boolean(json.fallback));
      })
      .catch(() => {
        if (!cancelled) setError("Network error while loading vault suggestions");
      });

    return () => {
      cancelled = true;
    };
  }, [symbols]);

  if (symbols.length === 0) {
    return <p className="text-sm text-ink-muted">No holdings large enough to match against vaults.</p>;
  }

  if (error) {
    return <div className="rounded-md border-l-4 border-error bg-error/10 px-4 py-3 text-sm text-ink">{error}</div>;
  }

  if (suggestions === null) {
    return <p className="text-sm text-ink-muted">Loading vault suggestions…</p>;
  }

  if (suggestions.length === 0) {
    return (
      <p className="text-sm text-ink-muted">
        No Polygon vaults currently match what this wallet holds — try the deposit widget below directly.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="text-sm font-semibold text-ink-muted">
        {fallback ? "Vaults available on Polygon (general, not matched to this wallet)" : "Vaults for what you're holding"}
      </div>
      {suggestions.map((s) => (
        <div
          key={s.id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface-1 px-5 py-4"
        >
          <div>
            <div className="font-semibold text-ink">
              {s.symbol} <span className="font-normal text-ink-muted">on {s.protocol}</span>
            </div>
            {s.tvlUsd !== undefined && (
              <div className="mt-0.5 font-mono text-xs text-ink-subdued">{usd(s.tvlUsd)} TVL</div>
            )}
          </div>
          <div className="flex items-center gap-4">
            <div className="font-mono text-lg font-bold text-primary">{formatApy(s.apy)}</div>
            <button
              type="button"
              onClick={() => onSelect(s)}
              className="btn"
            >
              Deposit
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

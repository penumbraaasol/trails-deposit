"use client";

import { useMemo, useRef, useState } from "react";
import WalletForm from "@/components/WalletForm";
import WalletDashboard from "@/components/WalletDashboard";
import VaultSuggestions from "@/components/VaultSuggestions";
import VaultDepositWidget from "@/components/VaultDepositWidget";
import AgentRunPanel from "@/components/AgentRunPanel";
import Hero from "@/components/Hero";
import BrandFooter from "@/components/BrandFooter";
import { toSimplePositions, type WalletApiResponse } from "@/lib/types";
import type { MarketSuggestion } from "@/lib/trailsMarkets";

export default function Home() {
  const [data, setData] = useState<WalletApiResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<MarketSuggestion | null>(null);
  const widgetRef = useRef<HTMLDivElement>(null);

  async function handleSubmit(address: string) {
    setLoading(true);
    setError(null);
    setData(null);
    setSelection(null);
    try {
      const res = await fetch("/api/wallet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Something went wrong");
        return;
      }
      setData(json);
    } catch {
      setError("Network error while fetching wallet data");
    } finally {
      setLoading(false);
    }
  }

  function handleSelect(suggestion: MarketSuggestion) {
    setSelection(suggestion);
    widgetRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // Memoized so passing `positions` down doesn't create a new array reference on every
  // render (e.g. when `selection` changes after picking a suggestion) — that would
  // otherwise cascade into VaultSuggestions refetching unnecessarily.
  const positions = useMemo(() => (data ? toSimplePositions(data) : []), [data]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-16">
      <Hero />

      {/* Renders nothing until an agent creates an intent, then narrates it live.
          Sits above the lookup form so an agent run is the first thing on screen. */}
      <AgentRunPanel />

      <WalletForm onSubmit={handleSubmit} loading={loading} />

      {error && (
        <div className="rounded-md border-l-4 border-error bg-error/10 px-4 py-3 text-sm text-ink">{error}</div>
      )}

      {data && (
        <>
          <WalletDashboard portfolio={data.portfolio.data.attributes} pnl={data.pnl.data.attributes} positions={positions} />
          <VaultSuggestions positions={positions} onSelect={handleSelect} />
        </>
      )}

      <div ref={widgetRef}>
        <VaultDepositWidget selection={selection} />
      </div>

      <BrandFooter />
    </div>
  );
}

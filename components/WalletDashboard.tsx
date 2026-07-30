import type { PortfolioAttributes, PnlAttributes, SimplePosition } from "@/lib/types";

const TOP_HOLDINGS_LIMIT = 5;

function usd(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}

export default function WalletDashboard({
  portfolio,
  pnl,
  positions,
}: {
  portfolio: PortfolioAttributes;
  pnl: PnlAttributes;
  positions: SimplePosition[];
}) {
  const total = portfolio.total.positions;
  const change = portfolio.changes?.absolute_1d ?? 0;
  const changePct = portfolio.changes?.percent_1d ?? 0;
  const positive = change >= 0;

  const topHoldings = positions.slice(0, TOP_HOLDINGS_LIMIT);
  const remaining = positions.length - topHoldings.length;

  return (
    <div className="rounded-card border border-border bg-surface-1 p-6 shadow-s">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-sm font-semibold text-ink-muted">Total portfolio value</div>
          <div className="mt-1 font-mono text-[36px] font-bold leading-[1.1] tracking-tight text-ink">
            {usd(total)}
          </div>
          <span
            className={`mt-2 inline-flex items-center rounded-pill px-2.5 py-0.5 font-mono text-xs font-bold ${
              positive ? "bg-success/15 text-success" : "bg-error/15 text-error"
            }`}
          >
            {positive ? "+" : ""}
            {usd(change)} ({positive ? "+" : ""}
            {changePct.toFixed(2)}%) 24h
          </span>
        </div>

        <div className="flex gap-5">
          <div>
            <div className="text-xs font-semibold text-ink-muted">Realized</div>
            <div className={`font-mono text-sm font-bold ${pnl.realized_gain >= 0 ? "text-success" : "text-error"}`}>
              {usd(pnl.realized_gain)}
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold text-ink-muted">Unrealized</div>
            <div
              className={`font-mono text-sm font-bold ${pnl.unrealized_gain >= 0 ? "text-success" : "text-error"}`}
            >
              {usd(pnl.unrealized_gain)}
            </div>
          </div>
        </div>
      </div>

      {topHoldings.length > 0 && (
        <div className="mt-5 flex flex-col gap-1 border-t border-border pt-4">
          {topHoldings.map((p, i) => (
            <div key={`${p.fungibleId}-${p.chain}-${i}`} className="flex items-center justify-between py-1 text-sm">
              <span className="font-semibold text-ink">
                {p.symbol} <span className="font-normal text-ink-muted">· {p.chain}</span>
              </span>
              <span className="font-mono text-ink">{usd(p.value)}</span>
            </div>
          ))}
          {remaining > 0 && <div className="pt-1 text-xs text-ink-subdued">+{remaining} more holdings</div>}
        </div>
      )}
    </div>
  );
}

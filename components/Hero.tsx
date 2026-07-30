// Explains the product in one screen. All three steps are styled identically at rest
// and pick up the blue tint on hover — no step is permanently emphasised, so the eye
// reads them as a sequence rather than being pulled to one.

const STEPS = [
  {
    n: "01",
    title: "Know what you hold",
    body: "Funds your wallet and reads the wallet's real positions.",
    tag: "Zerion CLI",
  },
  {
    n: "02",
    title: "Deposit in one intent",
    body: "Bridges tokens from any chain, handles routing, and deposits directly into a DeFi vault on Polygon.",
    tag: "Trails SDK",
  },
  {
    n: "03",
    title: "Or let an agent do it",
    body: "Prompt in a Zerion MCP server session in plain language. The agent executes while you watch.",
    tag: "Zero-click",
  },
];

export default function Hero() {
  return (
    <header>
      {/* Set in type rather than logos — the wordmarks are given their own space in
          the footer (components/BrandFooter.tsx) instead of competing with the title. */}
      <h1 className="text-[44px] font-bold leading-[1.05] tracking-tight text-ink sm:text-[56px]">
        Zerion <span className="text-ink-subdued">&times;</span> Trails Deposit
      </h1>

      <p className="mt-5 max-w-2xl text-2xl font-medium leading-[1.2] tracking-tight text-ink sm:text-[30px]">
        Portfolio-aware vault discovery + one-click{" "}
        <span className="bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent">
          (or zero-click!)
        </span>{" "}
        deposits.
      </p>

      <ol className="mt-8 grid gap-3 sm:grid-cols-3">
        {STEPS.map((step) => (
          <li
            key={step.n}
            className="group rounded-[18px] border border-border bg-surface-1 p-5 transition-colors hover:border-primary/30 hover:bg-primary/[0.07]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="card-meta">{step.n}</span>
              <span className="card-tag bg-surface-2 text-ink-muted transition-colors group-hover:bg-primary group-hover:text-on-primary">
                {step.tag}
              </span>
            </div>
            <h3 className="card-title mt-3">{step.title}</h3>
            <p className="card-body mt-1.5">{step.body}</p>
          </li>
        ))}
      </ol>

      {/* Closing claim, deliberately after the three steps: it's what ties them
          together rather than another description of them. */}
      <p className="mt-5 text-sm font-medium text-ink-muted">
        Every action logged and linkable for review in one app.
      </p>
    </header>
  );
}

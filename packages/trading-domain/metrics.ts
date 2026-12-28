import { D } from "./risk";
import type { Result } from "./backtest";
import type Decimal from "decimal.js";
const sum = (values: string[]) => values.reduce((a, b) => a.plus(b), new D(0));
const div = (a: Decimal.Value, b: Decimal.Value) =>
  new D(b).isZero() ? null : new D(a).div(b).toFixed(8);
function distribution(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  return {
    n: values.length,
    p50: sorted[Math.ceil(values.length * 0.5) - 1] ?? null,
    p95: sorted[Math.ceil(values.length * 0.95) - 1] ?? null,
    max: sorted.at(-1) ?? null,
  };
}
function bootstrap(values: string[], seed: number) {
  if (values.length < 2) return null;
  let state = seed;
  const samples = Array.from({ length: 500 }, () => {
    let total = new D(0);
    for (let i = 0; i < values.length; i += 2) {
      state = (state * 16807) % 2147483647;
      const j = state % values.length;
      total = total.plus(values[j]);
      if (i + 1 < values.length)
        total = total.plus(values[(j + 1) % values.length]);
    }
    return total;
  }).sort((a, b) => a.cmp(b));
  return {
    block: 2,
    iterations: 500,
    p025: samples[12].toFixed(2),
    p975: samples[487].toFixed(2),
  };
}
export function summarize(rows: Result[], seed: number) {
  const trades = rows.flatMap((r) => (r.trade ? [r.trade] : []));
  const wins = trades.filter((t) => new D(t.net).gt(0)),
    losses = trades.filter((t) => new D(t.net).lt(0));
  const gross = sum(wins.map((t) => t.net)),
    lost = sum(losses.map((t) => t.net));
  const start = new D(10000);
  let balance = start,
    peak = start,
    dd = new D(0),
    ddPct = new D(0),
    under = 0,
    previous = 0,
    below = false;
  const equity = rows.flatMap((row) => {
    const opening = balance;
    return row.curve.map((mark) => {
      const at = Date.parse(mark.at);
      if (at < previous) throw Error("Nonchronological curve");
      if (below) under += at - previous;
      previous = at;
      balance = opening.plus(mark.equity).minus(start);
      peak = D.max(balance, peak);
      const fall = peak.minus(balance),
        ratio = fall.div(peak).mul(100);
      below = fall.gt(0);
      dd = D.max(dd, fall);
      ddPct = D.max(ddPct, ratio);
      return {
        at: mark.at,
        equity: balance.toFixed(2),
        drawdown: fall.toFixed(2),
        drawdownPct: ratio.toFixed(8),
      };
    });
  });
  const pnl = gross.plus(lost);
  if (!balance.minus(start).eq(pnl))
    throw Error("Equity reconciliation failure");
  const returns = rows.map((r) => new D(r.trade?.net ?? 0).div(start));
  const n = returns.length;
  const mean = n ? sum(returns.map((r) => r.toFixed())).div(n) : new D(0);
  const variance =
    n > 1
      ? sum(returns.map((r) => r.minus(mean).pow(2).toFixed())).div(n - 1)
      : new D(0);
  const downside = n
    ? sum(returns.map((r) => D.min(0, r).pow(2).toFixed())).div(n)
    : new D(0);
  const holding = trades.reduce((x, t) => x + t.holdingMs, 0);
  const count = trades.length;
  const costs = Object.fromEntries(
    (
      [
        "fees",
        "financing",
        "commission",
        "rounding",
        "charged",
        "spread",
        "slippage",
      ] as const
    ).map((k) => [k, sum(trades.map((t) => t[k])).toFixed()]),
  );
  const splits = Object.fromEntries(
    (["strategy", "session", "regime", "news", "reason"] as const).map((k) => [
      k,
      Object.fromEntries(
        [...new Set(rows.map((r) => r[k]))].map((v) => {
          const group = rows.filter((r) => r[k] === v);
          return [
            v,
            {
              observations: group.length,
              closed: group.filter((r) => r.trade).length,
              net: sum(group.map((r) => r.trade?.net ?? "0")).toFixed(2),
            },
          ];
        }),
      ),
    ]),
  );
  return {
    observations: n,
    count,
    net: pnl.toFixed(2),
    returnPct: div(pnl.mul(100), start),
    maxDrawdown: dd.toFixed(2),
    maxDrawdownPct: ddPct.toFixed(8),
    timeUnderwaterMs: under,
    exposureMs: holding,
    exposurePct: div(holding * 100, n * 7000),
    wins: wins.length,
    losses: losses.length,
    breakeven: count - wins.length - losses.length,
    averageWin: div(gross, wins.length),
    averageLoss: div(lost, losses.length),
    expectancy: div(pnl, count),
    averageR: div(sum(trades.map((t) => t.r)), count),
    profitFactor: div(gross, lost.abs()),
    winRate: div(wins.length, count),
    turnover: sum(trades.map((t) => t.turnover)).toFixed(2),
    costs,
    sharpe: div(mean, variance.sqrt()),
    sortino: div(mean, downside.sqrt()),
    blocked: n - count,
    executionFailures: rows.filter((r) =>
      ["FEED_OUTAGE", "DISPATCH_REJECTED", "LATENCY_EXPIRED"].includes(
        r.reason,
      ),
    ).length,
    latencyMs: distribution(trades.map((t) => t.latencyMs)),
    slipTicksPerLeg: distribution(trades.map((t) => t.slipTicks)),
    bootstrapNet: bootstrap(
      rows.map((r) => r.trade?.net ?? "0"),
      seed,
    ),
    splits,
    equity,
  };
}

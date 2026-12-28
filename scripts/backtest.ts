import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  renameSync,
  mkdtempSync,
} from "node:fs";
import { dataset } from "../packages/test-fixtures/history";
import { fixturePolicy } from "../packages/test-fixtures/risk";
import { digest } from "../packages/trading-domain/market";
import {
  assumptions,
  replayWindow,
  trials,
} from "../packages/trading-domain/backtest";
import { summarize } from "../packages/trading-domain/metrics";
import {
  asObserved,
  cached,
  freezeMock,
  model,
  prepare,
  type Cache,
} from "./history";

const seed = 260601;
const warnings = [
  "SIMULATED synthetic event study only. No broker observations, verified macro history, forward test or promotion.",
  "Each weekly event starts flat with USD 10000. Sum independent fixed-stake P&L without compounding. No continuous-account or persistent-halt performance inference.",
  "Early development windows 1–4, validation 5–8, fixed holdout 9–12. No selection or optimization. Expanding folds use disjoint warmups. Synthetic holdout is not independent market evidence.",
  "One weekly return per event. Sharpe and Sortino use zero benchmark and no annualization. Null means undefined. Drawdown persists until recovery. Exposure uses seven seconds per observed decision window.",
  "Two-window circular block bootstrap with 500 draws. Too few observations to infer significance. Simulated model uses frozen mock tools only. Retrospective models can leak training data.",
  "Only subsequent ordered ticks can fill. Full fills only, adverse slippage on both legs, stop gaps at next quote. No OHLC fills. Charged fees include financing and rounding. Spread and slippage are embedded in prices.",
  "BASELINE and MOCK use unchanged risk settings. LOW_COST, LOW_COST_MOCK and disruption drills use a separate hypothetical fee and slippage schedule. No settings promoted.",
];
function code() {
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  const paths = git(
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "packages",
    "scripts",
    "services/analysis/app",
    "services/analysis/uv.lock",
    "pnpm-lock.yaml",
    "package.json",
  )
    .split("\n")
    .sort();
  return {
    gitSha: git("rev-parse", "HEAD"),
    sourceHash: digest(
      paths.map((path) => [path, digest(readFileSync(path, "utf8"))]),
    ),
  };
}
export async function experiment(
  data: ReturnType<typeof dataset>,
  frozen?: Cache,
) {
  const { manifest, checksum, windows } = data;
  if (
    digest(manifest) !== checksum ||
    windows.length !== 12 ||
    windows.some(
      (w, i) =>
        digest(w) !== manifest.windows[i].hash ||
        (i > 0 &&
          w.bars[0].openAt <= (windows[i - 1].ticks.at(-1)?.receivedAt ?? "Z")),
    )
  )
    throw Error("Dataset drift or overlapping windows");
  const samples = prepare(windows);
  const policy = fixturePolicy(digest(manifest.spec));
  let cache = frozen;
  const results = [];
  for (const trial of trials) {
    if (trial === "MOCK" && !cache) cache = freezeMock(samples);
    const rows = await Promise.all(
      samples.map(async (s, i) => {
        const advice =
          trial.includes("MOCK") || trial === "NO_MODEL"
            ? await cached(s, trial === "NO_MODEL" ? {} : (cache ?? {}))
            : undefined;
        return replayWindow(
          s,
          windows[i].ticks,
          policy,
          trial,
          advice?.decision,
          (now) => asObserved(windows[i], now),
        );
      }),
    );
    const summarizePeriod = (start: number, end: number) => ({
      from: rows[start].at,
      to: rows[end - 1].at,
      ...summarize(rows.slice(start, end), seed),
    });
    const settings = assumptions(policy, trial);
    results.push({
      trial,
      settings,
      policyHash: digest(settings),
      rows,
      metrics: summarize(rows, seed),
      development: summarizePeriod(0, 4),
      validation: summarizePeriod(4, 8),
      holdout: summarizePeriod(8, 12),
      walkForward: [4, 8].map((i) => ({
        trainingEnd: rows[i - 1].at,
        test: summarizePeriod(i, i + 4),
      })),
    });
  }
  const { strategyId, strategyVersion, featureVersion, parameters } =
    samples[0].report;
  const config = {
    ...code(),
    seed,
    model,
    strategyId,
    strategyVersion,
    featureVersion,
    parameters,
    policy,
    trialPolicies: results.map((t) => [t.trial, t.policyHash]),
    cacheHash: digest(cache),
  };
  const body = {
    mode: "BACKTEST" as const,
    source: "SIMULATED" as const,
    manifest,
    checksum,
    config,
    configHash: digest(config),
    warnings,
    results,
  };
  return { report: { ...body, id: digest(body) }, cache };
}
export type Report = Awaited<ReturnType<typeof experiment>>["report"];
function exportsFor(report: Report) {
  const table = [
    "| Trial | Trades | Net USD | Max DD USD | Holdout N | Holdout net USD |",
    "|---|---:|---:|---:|---:|---:|",
  ];
  const csv = [
    "trial,period,snapshot,decisionAt,reason,ticket,side,lots,entryAt,exitAt,entry,exit,initialRisk,net,r,charged,spread,slippage,exitReason",
  ];
  const series = ["trial,at,equity,drawdown,drawdownPct"];
  for (const { trial, rows, metrics: m, holdout: h } of report.results) {
    table.push(
      `| ${trial} | ${m.count} | ${m.net} | ${m.maxDrawdown} | ${h.count} | ${h.net} |`,
    );
    rows.forEach((r, i) => {
      const t = r.trade;
      csv.push(
        [
          trial,
          i < 4 ? "development" : i < 8 ? "validation" : "holdout",
          r.snapshot,
          r.at,
          r.reason,
          t?.ticket,
          t?.side,
          t?.lots,
          t?.entryAt,
          t?.exitAt,
          t?.entry,
          t?.exit,
          t?.initialRisk,
          t?.net,
          t?.r,
          t?.charged,
          t?.spread,
          t?.slippage,
          t?.exitReason,
        ].join(","),
      );
    });
    for (const e of m.equity)
      series.push([trial, e.at, e.equity, e.drawdown, e.drawdownPct].join(","));
  }
  const text = [
    "# XAUUSD · SIMULATED backtest",
    `${report.manifest.from} to ${report.manifest.to}`,
    table.join("\n"),
    ...warnings,
    `Dataset SHA-256 ${report.checksum}`,
    `Git ${report.config.gitSha}`,
    `Configuration ${report.configHash}`,
    "Baseline decisions by reason",
    ...Object.entries(
      report.results.find((r) => r.trial === "BASELINE")?.metrics.splits
        .reason ?? {},
    ).map(([name, value]) => `- ${name} · ${value.observations}`),
    "Full version pins, trial policies, costs, window splits and uncertainty are in report.json.",
  ];
  return {
    "summary.md": text.join("\n\n"),
    "decisions.csv": csv.join("\n"),
    "equity.csv": series.join("\n"),
  };
}
async function main() {
  const data = dataset();
  const root = "reports/backtests";
  const verify = process.argv[2] === "--verify" ? process.argv[3] : undefined;
  if (
    process.argv[2] === "--verify" &&
    (!verify || !/^[0-9a-f]{64}$/.test(verify))
  )
    throw Error("Expected saved report digest");
  const frozen: Cache | undefined = verify
    ? JSON.parse(readFileSync(`${root}/${verify}/mock.json`, "utf8"))
    : undefined;
  const { report, cache } = await experiment(data, frozen);
  if (verify && report.id !== verify)
    throw Error("Source, dataset, cache or report changed");
  const destination = `${root}/${report.id}`;
  mkdirSync(root, { recursive: true });
  const files = {
    "report.json": JSON.stringify(report, null, 2),
    "mock.json": JSON.stringify(cache),
    "dataset.json": JSON.stringify(data),
    ...exportsFor(report),
  };
  if (existsSync(destination)) {
    for (const [path, value] of Object.entries(files))
      if (readFileSync(`${destination}/${path}`, "utf8") !== value)
        throw Error("Archive integrity failure");
  } else {
    const temp = mkdtempSync(`${root}/.pending-`);
    for (const [path, value] of Object.entries(files))
      writeFileSync(`${temp}/${path}`, value, { flag: "wx" });
    renameSync(temp, destination);
  }
  if (process.argv.includes("--save")) {
    const { startup } = await import("../packages/config");
    startup();
    const { publish } = await import("../packages/storage/backtests");
    await publish(report);
  }
  console.log(
    files["summary.md"].split("\n\n").slice(0, 3).join("\n\n"),
    "\n",
    destination,
  );
}
if (require.main === module)
  void main().catch((err) => {
    console.error(err instanceof Error ? err.message : "Backtest failed");
    process.exitCode = 1;
  });

import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  parseFeed,
  accountView,
  demoPreview,
} from "../packages/contracts/mac-feed";
import { windowsFeedFolder } from "../packages/storage/mac-feed";

it("restricts WSL to one explicitly selected native terminal folder", () => {
  const dir =
    "/mnt/c/Users/Test User/AppData/Roaming/MetaQuotes/Terminal/" +
    "A".repeat(32) +
    "/MQL5/Files";
  expect(windowsFeedFolder(dir)).toBe(dir);
  for (const path of [
    "",
    "/tmp",
    dir + "/..",
    dir.replace("Test User", ".."),
    dir.replace("AAAA", "GGGG"),
    dir.replace("MQL5", "Common"),
  ])
    expect(windowsFeedFolder(path)).toBeNull();
});
const now = Date.parse("2026-12-28T12:05:01.100Z");
const account = {
  source: "DEMO_BROKER",
  symbol: "XAUUSDm",
  currency: "USD",
  executionEnabled: false,
  tickMs: now,
  balance: "1000",
  equity: "1000",
  freeMargin: "1000",
  margin: "0",
  positions: 0,
  orders: 0,
  volumeMin: "0.01",
  volumeStep: "0.01",
  volumeMax: "5",
  tickSize: "0.01",
  tickLoss: "1",
  pythonRestriction: "NOT_SET",
  checks: {
    usdHedging: true,
    flat: true,
    marketExecution: true,
    fillOrKill: true,
    attachedProtection: true,
    fullSymbolMode: true,
    automatedTradingOff: true,
    externalPythonTradingOff: false,
  },
};
it.each([
  { tickMs: now - 3000 },
  { tickMs: now + 1 },
  { login: 123 },
  { executionEnabled: true },
  { positions: 1 },
  { pythonRestriction: "SET" },
  { currency: "EUR" },
  { margin: "-1" },
])("blocks unsafe demo account observations %o", (change) => {
  expect(() => accountView({ ...account, ...change }, now)).toThrow();
});
it("rounds a display example down and withholds it below the minimum or with exposure", () => {
  const view = accountView(account, now);
  expect(demoPreview(view)).toEqual({
    lots: "0.02",
    loss: "2.00",
    budget: "2.50",
  });
  expect(demoPreview({ ...view, volumeMin: "0.03" })).toBeNull();
  expect(demoPreview({ ...view, orders: 1 })).toBeNull();
});
function sample() {
  const series = Object.fromEntries(
    Object.entries({ M5: 300, M15: 900, H1: 3600, H4: 14400 }).map(
      ([key, seconds]) => {
        const last = Math.floor((now / 1000 + 7200) / seconds) * seconds - 7200;
        return [
          key,
          [last - seconds, last].map((at) => [
            at,
            "100.00",
            "100.20",
            "99.90",
            "100.02",
            32,
          ]),
        ];
      },
    ),
  );
  return {
    version: 1,
    mode: "DEMO",
    source: "DEMO_BROKER",
    symbol: "XAUUSDm",
    digits: 2,
    offset: 7200,
    timeMs: now,
    bid: "100.02",
    ask: "100.05",
    series,
  };
}
it("keeps a verified forming candle separate from the simulation", () => {
  const chart = parseFeed(sample(), now);
  expect(chart.series.M5[1].openAt).toBe("2026-12-28T12:05:00.000Z");
  expect(chart.series.H4[1].openAt).toBe("2026-12-28T10:00:00.000Z");
});
it.each([
  { mode: "REAL" },
  { mode: "LIVE" },
  { symbol: "EURUSD" },
  { source: "SIMULATED" },
  { bid: "100.06" },
  { timeMs: now - 3001 },
  { timeMs: now + 1001 },
  { login: 123 },
  { digits: 1 },
  { offset: 100 },
])("blocks invalid or private data %o", (change) => {
  expect(() => parseFeed({ ...sample(), ...change }, now)).toThrow();
});
it.each(["misaligned", "future", "overlap", "invalid range", "missing"])(
  "rejects %s candles",
  (issue) => {
    const s = sample();
    if (issue === "missing") delete s.series.H1;
    if (issue === "future") s.series.M5[1][0] = Number(s.series.M5[1][0]) + 300;
    if (issue === "misaligned") s.series.M5[0][0] = 1;
    if (issue === "overlap") s.series.M5[0][0] = s.series.M5[1][0];
    if (issue === "invalid range") s.series.M5[1][2] = "50.00";
    expect(() => parseFeed(s, now)).toThrow();
  },
);
it("indicator has no trading, network, DLL or account export interface", () => {
  const code = readFileSync("services/mac-feed/GoldDemoFeed.mq5", "utf8");
  expect(code).not.toMatch(
    /OrderSend|#include|#import|WebRequest|SocketCreate|AccountInfoDouble|FILE_COMMON/,
  );
  expect(code).toContain("ACCOUNT_TRADE_MODE_DEMO");
});

import { demoInput, demoKey } from "../packages/storage/demo";
it("binds research to closed candles, corrections and trigger expiry", () => {
  const feed = parseFeed(sample(), now);
  const key = demoKey(feed);
  expect(demoInput(feed).series.M5).toHaveLength(1);
  feed.series.M5[1].close = "100.01";
  expect(demoKey(feed)).toBe(key);
  feed.timeMs += 60000;
  expect(demoKey(feed)).not.toBe(key);
  feed.timeMs = now;
  feed.series.M5[0].close = "100.01";
  expect(demoKey(feed)).not.toBe(key);
});
it("keeps the timer during a disconnect and stops on changed identity", () => {
  const timer = readFileSync(
    "services/mac-feed/GoldDemoFeed.mq5",
    "utf8",
  ).split("void OnTimer()")[1];
  const guard = timer.slice(0, timer.indexOf("MqlTick tick"));
  expect(guard).toMatch(
    /!TerminalInfoInteger\(TERMINAL_CONNECTED\)[^{}]*\{[^{}]*return;/,
  );
  expect(guard.split("EventKillTimer()")[0]).toContain(
    "AccountInfoInteger(ACCOUNT_LOGIN)!=login",
  );
  expect(guard).toContain("AccountInfoString(ACCOUNT_SERVER)!=server");
  expect(guard).toContain("!=ACCOUNT_TRADE_MODE_DEMO");
  expect(guard).toContain("if(!IsDemo())");
  expect(guard).not.toMatch(/\b(login|server)\s*=[^=]/);
});

import { historyPage, timeframes } from "../packages/contracts/mac-feed";
it("validates extended MT5 history independently of research samples", () => {
  const feed = parseFeed(sample(), now);
  const end = Date.parse(feed.series.M5[1].openAt) / 1000;
  const rows = Array.from({ length: 2048 }, (_, i) => [
    end - (2047 - i) * 300,
    "100",
    "101",
    "99",
    "100",
    1,
  ]);
  const raw = {
    symbol: feed.symbol,
    offset: feed.offset,
    id: "nonce",
    more: true,
    rows,
  };
  const query = { tf: "M5" as const, before: "0" };
  expect(historyPage(raw, "nonce", feed, query).bars.length).toBe(2048);
  expect(() => historyPage(raw, "wrong", feed, query)).toThrow();
  expect(() =>
    historyPage({ ...raw, rows: rows.slice(0, 3) }, "nonce", feed, query),
  ).toThrow();
  expect(() =>
    historyPage({ ...raw, rows: [rows[0], rows[0]] }, "nonce", feed, query),
  ).toThrow();
  expect(() =>
    historyPage({ ...raw, symbol: "GOLD" }, "nonce", feed, query),
  ).toThrow();
  expect(timeframes.length).toBe(21);
  const source = readFileSync("services/mac-feed/GoldDemoFeed.mq5", "utf8");
  expect(source.match(/PERIOD_[A-Z0-9]+/g)?.slice(0, 21)).toEqual(
    timeframes.map((t) => `PERIOD_${t}`),
  );
});
it("rolls monthly bars by calendar month in broker time", () => {
  const feed = parseFeed(sample(), now);
  const start = Date.parse("2026-11-30T22:00:00Z") / 1000;
  const page = historyPage(
    {
      symbol: feed.symbol,
      offset: feed.offset,
      id: "a",
      more: false,
      rows: [[start, "100", "101", "99", "100", 1]],
    },
    "a",
    feed,
    { tf: "MN1", before: "0" },
  );
  expect(page.bars[0].closeAt).toBe("2026-12-31T22:00:00.000Z");
});

it("binds broker valuation to fresh minimum-volume account evidence", () => {
  const valuation = {
    tickMs: now,
    quantity: "0.01",
    buyLoss: "0.21",
    sellLoss: "0.21",
    buyMargin: "7.18",
    sellMargin: "7.18",
  };
  const row = {
    ...account,
    checks: { ...account.checks, automatedTradingOff: true },
    valuation,
  };
  expect(accountView(row, now).valuation).toEqual(valuation);
  for (const change of [
    { tickMs: now - 1 },
    { quantity: "0.02" },
    { buyLoss: "-1" },
  ]) {
    expect(() =>
      accountView({ ...row, valuation: { ...valuation, ...change } }, now),
    ).toThrow();
  }
  expect(() => accountView(row, now + 3000)).toThrow();
});

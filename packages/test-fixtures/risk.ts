import calendarData from "./calendar.json";
import { CalendarInput } from "../contracts/calendar";
import { assess } from "../trading-domain/calendar";
import sample from "./paper.json";
import {
  Candidate,
  AccountSnapshot,
  InstrumentSpec,
  Quote,
} from "../contracts";
import { Policy, initial, type Frame } from "../trading-domain/risk";
import { digest } from "../trading-domain/market";

export function fixturePolicy(specHash: string) {
  return Policy.parse({
    version: 1,
    mode: "PAPER",
    account: "paper-1",
    server: "FIXTURE",
    zone: "UTC",
    alias: "XAUUSD",
    specHash,
    perTradeBps: 25,
    aggregateBps: 50,
    dailyBps: 100,
    peakBps: 300,
    maxPositions: 1,
    maxEntries: 3,
    lossStreak: 2,
    minRR: 2,
    quoteMs: 3000,
    accountMs: 3000,
    decisionMs: 30000,
    calendarMs: 900000,
    barMs: 300000,
    spreadTicks: 25,
    spreadAtrBps: 1500,
    slipTicks: 2,
    driftTicks: 5,
    freeMargin: "2000",
    marginLevelPct: 300,
    lotCap: "0.50",
    notionalCap: "15000",
    leverage: 10,
    cooldownMs: 60000,
    startHour: 8,
    endHour: 18,
    commissionPerLot: "2",
    minCommission: "0.02",
    feesPerLot: "0.50",
    financingPerLot: "0.50",
    allowLive: false,
    allowStopWidening: false,
    allowPyramiding: false,
    allowAveragingDown: false,
  });
}
// This synthetic instrument is isolated from the read-only feed.
export function scenario(side: "BUY" | "SELL" = "BUY") {
  const account = AccountSnapshot.parse(sample.AccountSnapshot),
    quote = Quote.parse(sample.Quote);
  const spec = InstrumentSpec.parse({
    ...sample.InstrumentSpec,
    allowedOperations: ["OPEN", "CLOSE"],
  });
  const candidate = Candidate.parse({
    ...sample.Candidate,
    side,
    ...(side === "SELL" ? { stopLoss: "4010", takeProfit: "3970" } : {}),
  });
  const p = fixturePolicy(digest(spec));
  const now = Date.parse(quote.receivedAt);
  const l = initial(account);
  l.state = "RUNNING";
  l.leaseUntil = now + 60000;
  const calendar = CalendarInput.parse({
    ...calendarData,
    asOf: quote.receivedAt,
    versions: calendarData.versions.filter((v) =>
      v.eventType.startsWith("FOMC"),
    ),
  });
  const f: Frame = {
    calendar,
    macroHash: assess(calendar).id,
    account,
    quote,
    spec,
    candidate,
    decision: {
      ...sample.Decision,
      action: "SELECT",
      candidateId: candidate.candidateId,
      evidenceIds: candidate.evidenceIds,
      reasonCode: "SETUP_ELIGIBLE",
      summary: "Synthetic risk test",
    },
    now,
    epoch: 0,
    policyHash: digest(p),
    decisionAt: now,
    barAt: now - 1000,
    calendarAt: now - 1000,
    atr: "2",
    reference: side === "BUY" ? quote.ask : quote.bid,
    calendarClear: true,
    finalized: true,
    strategyEnabled: true,
    marketOpen: true,
    reconciled: true,
    protection: true,
  };
  return { f, l, p };
}

export function nextTick(f: Frame) {
  const next = structuredClone(f);
  next.now += 1000;
  const at = new Date(next.now).toISOString().replace(".000Z", "Z");
  next.quote = {
    ...next.quote,
    brokerAt: at,
    receivedAt: at,
    sequence: f.quote.sequence + 1,
  };
  next.account.brokerAt = at;
  return next;
}

import Decimal from "decimal.js";
import data from "./paper.json";
import { iso, step } from "../trading-domain/market";
export const clock = Date.parse(data.Quote.receivedAt);
const cents = (value: number) => new Decimal(value).div(100).toFixed(2);
export function feed() {
  let state = 137;
  const next = () => {
    state = (state * 16807) % 2147483647;
    return state;
  };
  let end = 399990;
  const bars = Array.from({ length: 48 * 48 }, (_, i) => {
    const closeAt = clock - 1000 - i * step;
    const start = end + (next() % 101) - 50;
    const row = {
      ...data.Bar,
      openAt: iso(closeAt - step),
      closeAt: iso(closeAt),
      availableAt: iso(closeAt + 1000),
      open: cents(start),
      close: cents(end),
      high: cents(Math.max(start, end) + (next() % 28)),
      low: cents(Math.min(start, end) - (next() % 28)),
      tickVolume: 20 + (next() % 180),
    };
    end = start;
    return row;
  }).reverse();
  return {
    bars,
    quote: { ...data.Quote },
    account: { ...data.AccountSnapshot },
    spec: {
      ...data.InstrumentSpec,
      capturedAt: bars[0].openAt,
      version: "paper-v1",
    },
  };
}

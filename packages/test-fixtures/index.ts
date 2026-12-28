import type { z } from "zod";
import { Account, ApprovedIntent, Quote } from "../contracts";
import fixture from "./paper.json";
export interface BrokerAdapter {
  getAccount(): Promise<z.infer<typeof Account>>;
  getQuote(symbol: "XAUUSD"): Promise<z.infer<typeof Quote>>;
  execute(intent: z.infer<typeof ApprovedIntent>): Promise<never>;
}
export function fakeBroker(input: unknown = fixture.Account): BrokerAdapter {
  const account = Object.freeze(Account.parse(input));
  return {
    async getAccount() {
      return account;
    },
    async getQuote(symbol) {
      if (symbol !== "XAUUSD") throw Error("Unknown symbol");
      return Quote.parse(fixture.Quote);
    },
    async execute(intent) {
      ApprovedIntent.parse(intent);
      throw Error("PAUSED");
    },
  };
}

// Recorded responses for reconciliation tests only. Never submit an intent.
export function fillObservation(scenario: "PARTIAL" | "TIMEOUT_AFTER_FILL") {
  return Object.freeze({
    source: "SIMULATED" as const,
    acknowledgement: scenario === "PARTIAL" ? "PARTIAL" : "UNKNOWN",
    requested: "0.02",
    reconciledQuantity: scenario === "PARTIAL" ? "0.01" : "0.02",
  });
}

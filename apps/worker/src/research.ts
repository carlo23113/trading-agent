import { readCalendar } from "../../../packages/storage/calendar";
import { latest } from "../../../packages/storage/market";
import { persist } from "../../../packages/storage/research";
import { projection } from "../../../packages/trading-domain/research";

export async function evaluateReplay() {
  const token = process.env.ANALYSIS_READ_TOKEN;
  if (!token || !/^[a-f0-9]{64}$/.test(token))
    throw Error("Missing analysis identity");
  const view = await latest();
  const calendar = await readCalendar(view.snapshot);
  const origin =
    process.env.FIXTURE_E2E === "1"
      ? "http://127.0.0.1:8300"
      : "http://127.0.0.1:8000";
  const response = await fetch(`${origin}/internal/v1/analyze`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(projection(view)),
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!response.ok) throw Error("Analysis unavailable");
  const result = await persist(view, await response.json());
  console.info(
    JSON.stringify({
      service: "worker",
      snapshotId: result.snapshotId,
      strategy: result.strategyId,
      reason: result.reason,
      entryEligible: false,
      macroSnapshotId: calendar.id,
      macroRisk: calendar.riskFlag,
      alerts: calendar.reasons,
    }),
  );
}

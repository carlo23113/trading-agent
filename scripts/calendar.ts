import { execFileSync } from "node:child_process";
import { assess } from "../packages/trading-domain/calendar";
import fixture from "../packages/test-fixtures/calendar.json";
const raw = execFileSync(
  "sh",
  [
    "scripts/python-service.sh",
    "analysis",
    "python",
    "-m",
    "app.macro",
    fixture.asOf,
  ],
  { encoding: "utf8", timeout: 30000 },
);
const report = assess(JSON.parse(raw));
if (report.id !== assess(fixture).id)
  throw Error("Macro fixture differs from provider replay");
console.log(JSON.stringify(report, null, 2));

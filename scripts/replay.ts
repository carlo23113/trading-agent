import { execFileSync } from "node:child_process";
import { calendarReplay } from "../packages/test-fixtures/calendar";

import { projection, verifyReport } from "../packages/trading-domain/research";

export function replay() {
  const { view } = calendarReplay();
  const output = execFileSync(
    "sh",
    ["scripts/python-service.sh", "analysis", "python", "-m", "app.replay"],
    {
      input: JSON.stringify(projection(view)),
      encoding: "utf8",
      timeout: 30000,
    },
  );
  return verifyReport(view, JSON.parse(output));
}
if (require.main === module) console.log(JSON.stringify(replay(), null, 2));

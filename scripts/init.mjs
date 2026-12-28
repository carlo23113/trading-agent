import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const password = randomBytes(32).toString("hex");
const template = readFileSync(".env.example", "utf8");
writeFileSync(
  ".env",
  template
    .replace("POSTGRES_PASSWORD=", `POSTGRES_PASSWORD=${password}`)
    .replace(
      "DATABASE_URL=",
      "DATABASE_URL=postgresql://trader:" +
        password +
        "@127.0.0.1:55432/xauusd",
    ),
  { flag: "wx", mode: 0o600 },
);

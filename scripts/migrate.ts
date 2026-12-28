import { spawnSync } from "node:child_process";
import { startup } from "../packages/config";
startup();
process.exitCode =
  spawnSync(
    "prisma",
    ["migrate", "deploy", "--schema", "apps/api/prisma/schema.prisma"],
    { stdio: "inherit" },
  ).status ?? 1;

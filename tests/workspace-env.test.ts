import { it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workspaceEnv } from "../packages/config";

it("loads workspace configuration from nested directories without using a nested env", () => {
  const root = mkdtempSync(join(tmpdir(), "owner-env-"));
  try {
    const web = join(root, "apps", "web");
    mkdirSync(web, { recursive: true });
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages: []");
    writeFileSync(join(web, ".env"), "SYNTHETIC=1");
    expect(workspaceEnv(web)).toBe(join(root, ".env"));
    expect(workspaceEnv(root)).toBe(join(root, ".env"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.e2e.ts",
  webServer: {
    command: "pnpm start:test",
    url: "http://127.0.0.1:3300",
    timeout: 120000,
    stdout: "pipe",
  },
});

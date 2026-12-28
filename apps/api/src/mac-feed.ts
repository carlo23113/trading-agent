import { Controller, Get, Header } from "@nestjs/common";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseFeed } from "../../../packages/contracts/mac-feed";
import { FixtureReader } from "./auth";

const file = "GoldDemoFeed-v1.json";
export async function readLocalFeed(path: string) {
  const fd = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await fd.stat();
    if (
      !stat.isFile() ||
      stat.size > 65536 ||
      stat.size < 1 ||
      stat.uid !== process.getuid?.() ||
      Math.abs(Date.now() - stat.mtimeMs) > 5000
    )
      throw Error("Untrusted snapshot");
    const bytes = Buffer.alloc(stat.size);
    if ((await fd.read(bytes)).bytesRead !== stat.size)
      throw Error("Incomplete snapshot");
    return parseFeed(JSON.parse(bytes.toString("utf8")), Date.now());
  } finally {
    await fd.close();
  }
}
@Controller("market")
export class MacFeedController {
  @Get("demo-chart")
  @Header("Cache-Control", "no-store")
  @FixtureReader(true)
  async latest() {
    const test = process.env.FIXTURE_E2E === "1";
    if (!test && process.platform !== "darwin") return { feed: null };
    const path = test
      ? join(process.cwd(), ".tools", file)
      : join(
          homedir(),
          "Library/Application Support/net.metaquotes.wine.metatrader5/drive_c/Program Files/MetaTrader 5/MQL5/Files",
          file,
        );
    try {
      return { feed: await readLocalFeed(path) };
    } catch {
      return { feed: null };
    }
  }
}

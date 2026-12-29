import { constants } from "node:fs";
import { open, realpath, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  parseFeed,
  accountView,
  historyPage,
  HistoryQuery,
  timeframes,
} from "../contracts/mac-feed";

const file = "GoldDemoFeed-v1.json";
async function readFileData(path: string, max: number) {
  const fd = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await fd.stat();
    if (
      !stat.isFile() ||
      stat.size > max ||
      stat.size < 1 ||
      stat.uid !== process.getuid?.() ||
      Math.abs(Date.now() - stat.mtimeMs) > 5000
    )
      throw Error("Untrusted snapshot");
    const bytes = Buffer.alloc(stat.size);
    if ((await fd.read(bytes)).bytesRead !== stat.size)
      throw Error("Incomplete snapshot");
    return JSON.parse(bytes.toString("utf8")) as unknown;
  } finally {
    await fd.close();
  }
}
export async function readLocalFeed(path: string) {
  return parseFeed(await readFileData(path, 65536), Date.now());
}
export function windowsFeedFolder(path: string) {
  return /^\/mnt\/c\/Users\/(?!\.{1,2}\/)[^/\\\r\n]+\/AppData\/Roaming\/MetaQuotes\/Terminal\/[a-fA-F0-9]{32}\/MQL5\/Files$/.test(
    path,
  )
    ? path
    : null;
}
async function folder() {
  if (process.env.FIXTURE_E2E === "1") return join(process.cwd(), ".tools");
  if (process.platform === "darwin")
    return join(
      homedir(),
      "Library/Application Support/net.metaquotes.wine.metatrader5/drive_c/Program Files/MetaTrader 5/MQL5/Files",
    );
  if (process.platform !== "linux") return null;
  const path = windowsFeedFolder(process.env.WSL_GOLD_FILES ?? "");
  return path && (await realpath(path).catch(() => null)) === path
    ? path
    : null;
}
async function snapshot(dir: string) {
  const feed = await readLocalFeed(join(dir, file)).catch(() => null);
  if (
    process.platform === "linux" &&
    process.env.FIXTURE_E2E !== "1" &&
    feed?.symbol !== "XAUUSDm"
  )
    return null;
  return feed;
}
export async function localFeed() {
  const dir = await folder();
  return dir ? snapshot(dir) : null;
}
export async function localAccount() {
  if (process.platform !== "linux" || process.env.FIXTURE_E2E === "1")
    return null;
  const dir = await folder();
  if (!dir) return null;
  const [profile, tail] = dir.split("/AppData/Roaming/MetaQuotes/Terminal/");
  const id = tail.split("/")[0].toUpperCase();
  const base = join(profile, "AppData/Local/GoldDemoMonitor");
  if ((await realpath(base)) !== base) return null;
  return accountView(
    await readFileData(join(base, id + ".json"), 4096),
    Date.now(),
  );
}
let pending = false;
export async function loadHistory(query: unknown) {
  const parsed = HistoryQuery.parse(query);
  if (pending || Number(parsed.before) > Date.now() / 1000) throw Error();
  pending = true;
  try {
    const dir = await folder();
    if (!dir) throw Error();
    const feed = await snapshot(dir);
    if (!feed) throw Error();
    const base = join(dir, "GoldDemoHistory-v1");
    const id = randomBytes(16).toString("hex");
    const tmp = base + "-" + id + ".tmp";
    await writeFile(
      tmp,
      [
        id,
        timeframes.indexOf(parsed.tf),
        parsed.before,
        Math.floor(Date.now() / 1000),
      ].join("|"),
      { flag: "wx", mode: 0o600 },
    );
    await rename(tmp, base + ".txt");
    for (let n = 0; n < 35; n++) {
      await sleep(120);
      const raw = await readFileData(base + ".json", 262144).catch(() => null);
      if (!raw || typeof raw !== "object" || !("id" in raw) || raw.id !== id)
        continue;
      const current = await snapshot(dir);
      if (
        !current ||
        current.symbol !== feed.symbol ||
        current.offset !== feed.offset ||
        current.digits !== feed.digits
      )
        throw Error();
      return historyPage(raw, id, current, parsed);
    }
    throw Error();
  } finally {
    pending = false;
  }
}

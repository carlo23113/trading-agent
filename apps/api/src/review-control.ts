import {
  Controller,
  Post,
  Headers,
  Param,
  UnprocessableEntityException,
  ConflictException,
  HttpCode,
} from "@nestjs/common";
import { execFile } from "node:child_process";
import { ReviewOwner } from "./auth";
import { autoReview } from "../../../packages/storage/auto-reviews";
import { localFeed } from "../../../packages/storage/mac-feed";

let state: "OFF" | "ON" | "FAILED" | "LIMIT" = "OFF";
let epoch = 0;
let busy = false;
let timer: ReturnType<typeof setTimeout> | undefined;
export const control = () => ({ state });
function invoke(input?: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "services/analysis/.venv/bin/python",
      [
        "-I",
        "-c",
        "import sys,runpy;sys.path.insert(0,'services/analysis');runpy.run_module('app.dashboard_review',run_name='__main__')",
        ...(input ? [] : ["check"]),
      ],
      {
        env: { LLM_PROVIDER: "MOCK", PATH: process.env.PATH },
        timeout: 14000,
        maxBuffer: 8192,
      },
      (err, out) => {
        if (err) return reject(Error("Analysis unavailable"));
        try {
          resolve(input ? JSON.parse(out) : null);
        } catch {
          reject(Error("Invalid summary"));
        }
      },
    );
    child.stdin?.on("error", () => {}).end(input ? JSON.stringify(input) : "");
  });
}
async function tick(id: number) {
  if (id !== epoch) return;
  busy = true;
  try {
    const status = await autoReview(async (input) => {
      if (id !== epoch) throw Error("Stopped");
      return invoke(input);
    });
    if (id !== epoch) return;
    if (status === "FAILED" || status === "STALE") {
      state = "FAILED";
      return;
    }
    state = status === "LIMIT" ? "LIMIT" : "ON";
    timer = setTimeout(() => void tick(id), 3000);
  } catch {
    if (id === epoch) state = "FAILED";
  } finally {
    busy = false;
  }
}
const seen = new Set<string>();
@Controller("market")
export class ReviewController {
  @Post("auto-review/:action")
  @HttpCode(200)
  @ReviewOwner(true)
  async change(
    @Param("action") action: string,
    @Headers("idempotency-key") key: string,
  ) {
    if (!/^[a-f0-9-]{36}$/.test(key) || !["on", "off"].includes(action))
      throw new UnprocessableEntityException();
    if (seen.has(key)) return control();
    if (seen.size >= 1024) seen.delete(seen.values().next().value as string);
    seen.add(key);
    if (action === "off") {
      epoch++;
      clearTimeout(timer);
      state = "OFF";
      return control();
    }
    if (state === "ON" || state === "LIMIT") return control();
    if (
      busy ||
      process.env.CI ||
      process.env.FIXTURE_E2E ||
      process.env.LLM_PROVIDER !== "MOCK"
    )
      throw new ConflictException();
    const id = ++epoch;
    try {
      await invoke();
      if (!(await localFeed()) || epoch !== id) throw Error();
    } catch {
      throw new ConflictException();
    }
    state = "ON";
    void tick(id);
    return control();
  }
}

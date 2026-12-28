import { journal } from "../../../packages/storage/auto-reviews";
import { latestBea } from "../../../packages/storage/bea";
import { Controller, Get, Header } from "@nestjs/common";
import { FixtureReader } from "./auth";
import { localFeed } from "../../../packages/storage/mac-feed";
import { demoResearch } from "../../../packages/storage/demo";
export { readLocalFeed } from "../../../packages/storage/mac-feed";
@Controller("market")
export class MacFeedController {
  @Get("demo-chart")
  @Header("Cache-Control", "no-store")
  @FixtureReader(true)
  async latest() {
    const feed = await localFeed();
    if (!feed) return { feed: null };
    const [research, bea, auto] = await Promise.all([
      demoResearch(feed).catch(() => null),
      latestBea(feed.timeMs).catch(() => null),
      journal().catch(() => null),
    ]);
    return Date.now() - feed.timeMs < 3000
      ? { feed, research, bea, auto }
      : { feed: null };
  }
}

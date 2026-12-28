import { control } from "./review-control";
import { journal } from "../../../packages/storage/auto-reviews";
import { latestBea } from "../../../packages/storage/bea";
import {
  Controller,
  Get,
  Header,
  Query,
  UnprocessableEntityException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { FixtureReader } from "./auth";
import { HistoryQuery } from "../../../packages/contracts/mac-feed";
import { localFeed, loadHistory } from "../../../packages/storage/mac-feed";
import { demoResearch } from "../../../packages/storage/demo";
export { readLocalFeed } from "../../../packages/storage/mac-feed";
@Controller("market")
export class MacFeedController {
  @Get("demo-history")
  @FixtureReader(true)
  async history(@Query() query: unknown) {
    if (!HistoryQuery.safeParse(query).success)
      throw new UnprocessableEntityException();
    return loadHistory(query).catch(() => {
      throw new ServiceUnavailableException();
    });
  }
  @Get("demo-chart")
  @Header("Cache-Control", "no-store")
  @FixtureReader(true)
  async latest() {
    const feed = await localFeed();
    if (!feed)
      return process.env.FIXTURE_E2E === "1"
        ? { feed: null }
        : { feed: null, control: control() };
    const [research, bea, auto] = await Promise.all([
      demoResearch(feed).catch(() => null),
      latestBea(feed.timeMs).catch(() => null),
      journal().catch(() => null),
    ]);
    return Date.now() - feed.timeMs < 3000
      ? { feed, research, bea, auto, control: control() }
      : { feed: null };
  }
}

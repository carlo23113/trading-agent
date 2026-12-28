import { research } from "../../../packages/storage/research";
import {
  Controller,
  Get,
  Query,
  UnprocessableEntityException,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { z } from "zod";
import { intervals } from "../../../packages/contracts";
import { FixtureReader } from "./auth";
import { latest } from "../../../packages/storage/market";
const account = z.strictObject({ accountId: z.string().min(1).max(64) });
const bars = z
  .strictObject({
    symbol: z.literal("XAUUSD"),
    tf: intervals,
    from: z.iso.datetime({ precision: 0 }),
    to: z.iso.datetime({ precision: 0 }),
  })
  .refine(
    (q) =>
      q.from < q.to && Date.parse(q.to) - Date.parse(q.from) <= 10 * 86400000,
  );
async function read() {
  try {
    return await latest();
  } catch {
    throw new ServiceUnavailableException();
  }
}
@Controller("market")
export class MarketController {
  @Get("snapshot/latest")
  @FixtureReader(true)
  async snapshot(@Query() query: unknown) {
    const q = account.safeParse(query);
    if (!q.success) throw new UnprocessableEntityException();
    if (q.data.accountId !== "paper-1") throw new ForbiddenException();
    const view = await read();
    return { ...view, analysis: await research(view).catch(() => null) };
  }
  @Get("bars")
  @FixtureReader(true)
  async history(@Query() query: unknown) {
    const parsed = bars.safeParse(query);
    if (!parsed.success) throw new UnprocessableEntityException();
    const { tf, from, to } = parsed.data;
    const view = await read();
    return view.series[tf].filter((b) => b.openAt >= from && b.closeAt <= to);
  }
}

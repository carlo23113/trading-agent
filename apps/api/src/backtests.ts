import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { FixtureReader } from "./auth";
import { readBacktest } from "../../../packages/storage/backtests";
@Controller("backtests")
export class BacktestController {
  private async read(id: string, trades: boolean) {
    if (!/^(latest|[0-9a-f]{64})$/.test(id))
      throw new UnprocessableEntityException();
    const result = await readBacktest(id, trades).catch(() => {
      throw new ServiceUnavailableException();
    });
    if (!result) throw new NotFoundException();
    return result;
  }
  @Get(":id")
  @FixtureReader(true)
  summary(@Param("id") id: string) {
    return this.read(id, false);
  }
  @Get(":id/trades")
  @FixtureReader(true)
  trades(@Param("id") id: string) {
    return this.read(id, true);
  }
}

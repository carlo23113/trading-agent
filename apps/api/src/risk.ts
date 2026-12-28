import {
  Controller,
  Get,
  ForbiddenException,
  Param,
  ServiceUnavailableException,
} from "@nestjs/common";
import { FixtureReader } from "./auth";
import { riskStatus } from "../../../packages/storage/risk";
@Controller("accounts")
export class RiskController {
  @Get(":id/risk")
  @FixtureReader(true)
  async status(@Param("id") account: string) {
    if (account !== "paper-1") throw new ForbiddenException();
    try {
      return await riskStatus();
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}

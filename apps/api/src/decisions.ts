import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Query,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { z } from "zod";
import { journal } from "../../../packages/storage/decisions";
import { FixtureReader } from "./auth";
const params = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z
    .string()
    .regex(/^(?:[1-9]|1[0-9]|2[0-5])$/)
    .default("10"),
});
@Controller("accounts")
export class DecisionsController {
  @Get(":id/decisions")
  @FixtureReader(true)
  async history(@Param("id") accountId: string, @Query() query: unknown) {
    if (accountId !== "paper-1") throw new ForbiddenException();
    const parsed = params.safeParse(query);
    if (!parsed.success) throw new UnprocessableEntityException();
    try {
      return await journal(Number(parsed.data.limit), parsed.data.cursor);
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}

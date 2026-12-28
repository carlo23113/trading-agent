import "reflect-metadata";
import { randomUUID } from "node:crypto";
import {
  Controller,
  Get,
  Module,
  ServiceUnavailableException,
  HttpException,
  type ArgumentsHost,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { rateLimit } from "express-rate-limit";
import type { Request, Response } from "express";
import { Client } from "pg";
import { createClient } from "redis";
import { startup } from "../../../packages/config";
import { AuthGuard, PublicProbe } from "./auth";
const status = startup();
function failure(res: Response, code: number) {
  const correlationId = randomUUID();
  const message: Record<number, string> = {
    401: "Authentication required",
    404: "Route unavailable",
    422: "No input expected",
    429: "Retry later",
    503: "Check migrations, PostgreSQL, Redis and analysis",
  };
  console.warn(JSON.stringify({ code, correlationId }));
  res.status(code).json({
    code: `HTTP_${code}`,
    message: message[code] ?? "Request failed",
    correlationId,
    details: [],
  });
}
@Controller()
class Health {
  @Get("health")
  @PublicProbe(true)
  health() {
    return status;
  }
  @Get("ready")
  @PublicProbe(true)
  async ready() {
    const db = new Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 1500,
      query_timeout: 1500,
    });
    const redis = createClient({
      url: process.env.REDIS_URL,
      socket: { connectTimeout: 1500, reconnectStrategy: false },
    });
    redis.on("error", () => {});
    db.on("error", () => {});
    try {
      await db.connect();
      await db.query("SELECT 1 FROM datasets LIMIT 1");
      await redis.connect();
      await redis.withCommandOptions({ timeout: 1500 }).ping();
      const analysis = await fetch("http://127.0.0.1:8000/internal/v1/ready", {
        signal: AbortSignal.timeout(1500),
        redirect: "error",
      });
      if (!analysis.ok || (await analysis.json()).ready !== true) throw Error();
      return { ready: true };
    } catch {
      throw new ServiceUnavailableException();
    } finally {
      if (redis.isOpen) redis.destroy();
      await db.end().catch(() => {});
    }
  }
}
@Module({ controllers: [Health] })
class Api {}
async function main() {
  const app = await NestFactory.create(Api, {
    logger: false,
    bodyParser: false,
  });
  app.setGlobalPrefix("api/v1");
  app.useGlobalGuards(new AuthGuard());
  app.useGlobalFilters({
    catch(e: unknown, ctx: ArgumentsHost) {
      failure(
        ctx.switchToHttp().getResponse<Response>(),
        e instanceof HttpException ? e.getStatus() : 500,
      );
    },
  });
  app.use(
    rateLimit({
      windowMs: 60000,
      limit: 90,
      handler: (_req, res) => failure(res, 429),
    }),
  );
  app.use((req: Request, res: Response, next: () => void) => {
    res.setHeader("Cache-Control", "no-store");
    if (
      req.url.includes("?") ||
      req.headers["transfer-encoding"] ||
      Number(req.headers["content-length"] ?? 0) !== 0
    )
      return failure(res, 422);
    next();
  });
  await app.listen(3100, "127.0.0.1");
}
void main();

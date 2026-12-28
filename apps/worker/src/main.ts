import { watchDemo } from "./demo";
import { evaluateReplay } from "./research";
import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { startup } from "../../../packages/config";
@Module({})
class Worker {}
async function main() {
  const status = startup();
  const app = await NestFactory.createApplicationContext(Worker, {
    logger: false,
  });
  app.enableShutdownHooks();
  let attempts = 0;
  let pending = true;
  const run = async () => {
    try {
      attempts++;
      await evaluateReplay();
      pending = false;
    } catch {
      console.warn(
        JSON.stringify({
          service: "worker",
          code: "REPLAY_UNAVAILABLE",
          attempts,
          entriesEnabled: false,
        }),
      );
      setTimeout(run, Math.min(30000, 500 * 2 ** Math.min(attempts, 6)));
    }
  };
  void run();
  watchDemo();
  const heartbeat = () =>
    console.info(
      JSON.stringify({ service: "worker", ...status, jobs: pending ? 1 : 0 }),
    );
  heartbeat();
  setInterval(heartbeat, 60000);
}
void main();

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
  const heartbeat = () =>
    console.info(JSON.stringify({ service: "worker", ...status, jobs: 0 }));
  heartbeat();
  setInterval(heartbeat, 60000);
}
void main();

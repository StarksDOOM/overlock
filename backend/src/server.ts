import http from "http";
import dotenv from "dotenv";
import { app } from "./app";
import { pgPool } from "./config/postgres";
import { redisClient } from "./config/redis";
import { attachWebSocketServer, closeWebSocketServer } from "./realtime/ws.server";

dotenv.config();

const PORT = Number(process.env.PORT ?? 4000);
const server = http.createServer(app);

attachWebSocketServer(server);

async function start(): Promise<void> {
  try {
    await redisClient.connect();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn("Redis initial connect warning:", msg);
  }

  server.listen(PORT, () => {
    console.log(`Overlock API running on http://localhost:${PORT}`);
    console.log(`Swagger UI available at http://localhost:${PORT}/docs`);
    console.log(`WebSocket stream available at ws://localhost:${PORT}/ws`);
  });
}

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}. Shutting down gracefully...`);
  await closeWebSocketServer();
  server.close(() => {
    void pgPool.end();
    redisClient.disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

void start();

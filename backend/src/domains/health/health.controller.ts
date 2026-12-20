import { Controller, Get, Route, Tags } from "tsoa";
import { pgPool } from "../../config/postgres";
import { redisClient } from "../../config/redis";

interface HealthResponse {
  status: "ok" | "degraded";
  timestamp: string;
  services: {
    postgres: "up" | "down";
    redis: "up" | "down";
  };
}

@Route("health")
@Tags("Health")
export class HealthController extends Controller {
  @Get("/")
  public async getHealth(): Promise<HealthResponse> {
    let pgStatus: "up" | "down" = "down";
    let redisStatus: "up" | "down" = "down";

    try {
      await pgPool.query("SELECT 1");
      pgStatus = "up";
    } catch {
      pgStatus = "down";
    }

    try {
      const pong = await redisClient.ping();
      if (pong === "PONG") redisStatus = "up";
    } catch {
      redisStatus = "down";
    }

    const healthy = pgStatus === "up" && redisStatus === "up";
    if (!healthy) {
      this.setStatus(503);
    }

    return {
      status: healthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      services: {
        postgres: pgStatus,
        redis: redisStatus,
      },
    };
  }
}

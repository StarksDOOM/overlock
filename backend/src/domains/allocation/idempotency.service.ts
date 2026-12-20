import { redisClient } from "../../config/redis";

const DEFAULT_TTL_SECONDS = 86400; // 24 hours
const KEY_PREFIX = "overlock:idempotency:";

export interface IdempotencyRecord<T = unknown> {
  status: "PROCESSING" | "COMPLETED";
  response?: T;
}

export class IdempotencyService {
  private buildKey(key: string): string {
    return `${KEY_PREFIX}${key}`;
  }

  public async get<T>(key: string): Promise<IdempotencyRecord<T> | null> {
    const raw = await redisClient.get(this.buildKey(key));
    if (!raw) return null;
    return JSON.parse(raw) as IdempotencyRecord<T>;
  }

  public async acquire(key: string, ttlSeconds = DEFAULT_TTL_SECONDS): Promise<boolean> {
    const payload: IdempotencyRecord = { status: "PROCESSING" };
    const result = await redisClient.set(
      this.buildKey(key),
      JSON.stringify(payload),
      "EX",
      ttlSeconds,
      "NX"
    );
    return result === "OK";
  }

  public async storeResponse<T>(
    key: string,
    response: T,
    ttlSeconds = DEFAULT_TTL_SECONDS
  ): Promise<void> {
    const payload: IdempotencyRecord<T> = {
      status: "COMPLETED",
      response,
    };
    await redisClient.set(this.buildKey(key), JSON.stringify(payload), "EX", ttlSeconds);
  }

  public async release(key: string): Promise<void> {
    await redisClient.del(this.buildKey(key));
  }
}

export const idempotencyService = new IdempotencyService();

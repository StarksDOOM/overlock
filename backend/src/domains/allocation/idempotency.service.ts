import { createHash, randomUUID } from "crypto";
import { redisClient } from "../../config/redis";

const DEFAULT_TTL_SECONDS = 86400; // 24 hours
const KEY_PREFIX = "overlock:idempotency:";

const RELEASE_IF_OWNER_SCRIPT = `
local raw = redis.call("GET", KEYS[1])
if not raw then
  return 0
end
local ok, decoded = pcall(cjson.decode, raw)
if ok and decoded["token"] == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

const STORE_IF_OWNER_SCRIPT = `
local raw = redis.call("GET", KEYS[1])
if not raw then
  redis.call("SET", KEYS[1], ARGV[2], "EX", ARGV[3])
  return 1
end
local ok, decoded = pcall(cjson.decode, raw)
if ok and decoded["token"] == ARGV[1] then
  redis.call("SET", KEYS[1], ARGV[2], "EX", ARGV[3])
  return 1
end
return 0
`;

export interface IdempotencyRecord<T = unknown> {
  status: "PROCESSING" | "COMPLETED";
  requestHash?: string;
  token?: string;
  response?: T;
}

export interface IdempotencyRequestFingerprint {
  inventory_id: string;
  user_id: string;
  amount: number;
}

export class IdempotencyService {
  private buildKey(key: string): string {
    return `${KEY_PREFIX}${key}`;
  }

  public hashRequest(payload: IdempotencyRequestFingerprint): string {
    const canonical = JSON.stringify({
      inventory_id: payload.inventory_id,
      user_id: payload.user_id.trim(),
      amount: payload.amount,
    });
    return createHash("sha256").update(canonical).digest("hex");
  }

  public async get<T>(key: string): Promise<IdempotencyRecord<T> | null> {
    const raw = await redisClient.get(this.buildKey(key));
    if (!raw) return null;
    return JSON.parse(raw) as IdempotencyRecord<T>;
  }

  public async acquire(
    key: string,
    requestHash?: string,
    ttlSeconds = DEFAULT_TTL_SECONDS,
    token: string = randomUUID()
  ): Promise<string | null> {
    const payload: IdempotencyRecord = {
      status: "PROCESSING",
      ...(requestHash ? { requestHash } : {}),
      token,
    };
    const result = await redisClient.set(
      this.buildKey(key),
      JSON.stringify(payload),
      "EX",
      ttlSeconds,
      "NX"
    );
    return result === "OK" ? token : null;
  }

  public async storeResponse<T>(
    key: string,
    response: T,
    requestHash?: string,
    ownerToken?: string,
    ttlSeconds = DEFAULT_TTL_SECONDS
  ): Promise<boolean> {
    const payload: IdempotencyRecord<T> = {
      status: "COMPLETED",
      ...(requestHash ? { requestHash } : {}),
      response,
    };
    const serialized = JSON.stringify(payload);
    if (ownerToken) {
      const updated = await redisClient.eval(
        STORE_IF_OWNER_SCRIPT,
        1,
        this.buildKey(key),
        ownerToken,
        serialized,
        String(ttlSeconds)
      );
      return Number(updated) === 1;
    }
    await redisClient.set(this.buildKey(key), serialized, "EX", ttlSeconds);
    return true;
  }

  public async release(key: string, ownerToken?: string): Promise<boolean> {
    if (ownerToken) {
      const deleted = await redisClient.eval(
        RELEASE_IF_OWNER_SCRIPT,
        1,
        this.buildKey(key),
        ownerToken
      );
      return Number(deleted) === 1;
    }
    const deleted = await redisClient.del(this.buildKey(key));
    return Number(deleted) > 0;
  }
}

export const idempotencyService = new IdempotencyService();

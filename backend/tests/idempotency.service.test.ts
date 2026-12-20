jest.mock("../src/config/redis", () => ({
  redisClient: {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    eval: jest.fn(),
  },
}));

import { redisClient } from "../src/config/redis";
import { IdempotencyService } from "../src/domains/allocation/idempotency.service";

const mockRedis = redisClient as jest.Mocked<typeof redisClient>;

describe("IdempotencyService", () => {
  const service = new IdempotencyService();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("produces deterministic SHA-256 request fingerprints", () => {
    const h1 = service.hashRequest({ inventory_id: "inv-1", user_id: " u1 ", amount: 5 });
    const h2 = service.hashRequest({ inventory_id: "inv-1", user_id: "u1", amount: 5 });
    const h3 = service.hashRequest({ inventory_id: "inv-1", user_id: "u1", amount: 6 });

    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("returns null when key does not exist", async () => {
    mockRedis.get.mockResolvedValue(null);
    const result = await service.get("missing-key");
    expect(result).toBeNull();
    expect(mockRedis.get).toHaveBeenCalledWith("overlock:idempotency:missing-key");
  });

  it("parses stored completed record", async () => {
    mockRedis.get.mockResolvedValue(
      JSON.stringify({ status: "COMPLETED", requestHash: "abc", response: { ok: true } })
    );
    const result = await service.get<{ ok: boolean }>("done-key");
    expect(result).toEqual({ status: "COMPLETED", requestHash: "abc", response: { ok: true } });
  });

  it("acquires ownership-aware lock using SET NX EX", async () => {
    mockRedis.set.mockResolvedValue("OK");
    const token = await service.acquire("new-key", "hash-1", 60, "tok-1");
    expect(token).toBe("tok-1");
    expect(mockRedis.set).toHaveBeenCalledWith(
      "overlock:idempotency:new-key",
      JSON.stringify({ status: "PROCESSING", requestHash: "hash-1", token: "tok-1" }),
      "EX",
      60,
      "NX"
    );
  });

  it("returns null when lock already held", async () => {
    mockRedis.set.mockResolvedValue(null);
    const token = await service.acquire("busy-key", "hash-1");
    expect(token).toBeNull();
  });

  it("uses ownership-aware Lua eval when storing and releasing with a token", async () => {
    mockRedis.eval.mockResolvedValue(1);

    const stored = await service.storeResponse("k1", { id: "alloc-1" }, "hash-1", "tok-1", 120);
    expect(stored).toBe(true);
    expect(mockRedis.eval).toHaveBeenCalledWith(
      expect.stringContaining("decoded[\"token\"] == ARGV[1]"),
      1,
      "overlock:idempotency:k1",
      "tok-1",
      JSON.stringify({ status: "COMPLETED", requestHash: "hash-1", response: { id: "alloc-1" } }),
      "120"
    );

    const released = await service.release("k1", "tok-1");
    expect(released).toBe(true);
    expect(mockRedis.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call(\"DEL\", KEYS[1])"),
      1,
      "overlock:idempotency:k1",
      "tok-1"
    );
  });
});

jest.mock("../src/config/redis", () => ({
  redisClient: {
    get: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
  },
}));

import { redisClient } from "../src/config/redis";
import { IdempotencyService } from "../src/domains/allocation/idempotency.service";

const mockRedis = redisClient as jest.Mocked<typeof redisClient>;

describe("IdempotencyService", () => {
  const service = new IdempotencyService();

  it("returns null when key does not exist", async () => {
    mockRedis.get.mockResolvedValue(null);
    const result = await service.get("missing-key");
    expect(result).toBeNull();
    expect(mockRedis.get).toHaveBeenCalledWith("overlock:idempotency:missing-key");
  });

  it("parses stored completed record", async () => {
    mockRedis.get.mockResolvedValue(
      JSON.stringify({ status: "COMPLETED", response: { ok: true } })
    );
    const result = await service.get<{ ok: boolean }>("done-key");
    expect(result).toEqual({ status: "COMPLETED", response: { ok: true } });
  });

  it("acquires lock using SET NX EX", async () => {
    mockRedis.set.mockResolvedValue("OK");
    const acquired = await service.acquire("new-key", 60);
    expect(acquired).toBe(true);
    expect(mockRedis.set).toHaveBeenCalledWith(
      "overlock:idempotency:new-key",
      JSON.stringify({ status: "PROCESSING" }),
      "EX",
      60,
      "NX"
    );
  });

  it("returns false when lock already held", async () => {
    mockRedis.set.mockResolvedValue(null);
    const acquired = await service.acquire("busy-key");
    expect(acquired).toBe(false);
  });

  it("stores completed response and releases key", async () => {
    mockRedis.set.mockResolvedValue("OK");
    mockRedis.del.mockResolvedValue(1);

    await service.storeResponse("k1", { id: "alloc-1" }, 120);
    expect(mockRedis.set).toHaveBeenCalledWith(
      "overlock:idempotency:k1",
      JSON.stringify({ status: "COMPLETED", response: { id: "alloc-1" } }),
      "EX",
      120
    );

    await service.release("k1");
    expect(mockRedis.del).toHaveBeenCalledWith("overlock:idempotency:k1");
  });
});

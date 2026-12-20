import { pgPool } from "../src/config/postgres";
import { redisClient } from "../src/config/redis";
import { runMigrations } from "../src/config/migrate";
import { allocationService } from "../src/domains/allocation/allocation.service";

describe("Concurrency Proof (Integration)", () => {
  beforeAll(async () => {
    await runMigrations();
    await redisClient.connect();
  });

  afterAll(async () => {
    await pgPool.end();
    redisClient.disconnect();
  });

  it("handles 10 concurrent allocations without overselling", async () => {
    // Stock = 5, 10 concurrent requests each asking for 1 unit
    const item = await allocationService.createInventory({
      name: `Concurrency-Test-${Date.now()}`,
      available_stock: 5,
      currency: "USD",
    });

    const attempts = Array.from({ length: 10 }, (_, idx) =>
      allocationService.allocate(
        {
          inventory_id: item.id,
          user_id: `stress-user-${idx}`,
          amount: 1,
        },
        `stress-key-${item.id}-${idx}`
      )
    );

    const results = await Promise.allSettled(attempts);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(5);
    expect(rejected).toHaveLength(5);

    const finalItem = await allocationService.getInventoryById(item.id);
    expect(finalItem.available_stock).toBe(0);
    expect(finalItem.reserved_stock).toBe(5);
  });

  it("deduplicates concurrent requests sharing the same X-Idempotency-Key", async () => {
    const item = await allocationService.createInventory({
      name: `Idempotency-Burst-${Date.now()}`,
      available_stock: 10,
      currency: "USD",
    });

    const sharedKey = `same-key-${item.id}`;
    const attempts = Array.from({ length: 10 }, (_, idx) =>
      allocationService.allocate(
        {
          inventory_id: item.id,
          user_id: `burst-user-${idx}`,
          amount: 1,
        },
        sharedKey
      )
    );

    const results = await Promise.allSettled(attempts);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    expect(fulfilled.length + rejected.length).toBe(10);

    const finalItem = await allocationService.getInventoryById(item.id);
    expect(finalItem.available_stock).toBe(9);
    expect(finalItem.reserved_stock).toBe(1);
  });
});

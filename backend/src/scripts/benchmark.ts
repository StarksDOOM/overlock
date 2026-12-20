import { performance } from "perf_hooks";
import { pgPool } from "../config/postgres";
import { redisClient } from "../config/redis";
import { runMigrations } from "../config/migrate";
import { allocationService } from "../domains/allocation/allocation.service";

const TIERS = (process.env.BENCH_TIERS ?? "1000,5000,10000")
  .split(",")
  .map((v) => Number(v.trim()))
  .filter((v) => v > 0);
const INITIAL_STOCK = Number(process.env.BENCH_STOCK ?? 250);

function percentile(sorted: number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function runScenario(
  name: string,
  requests: number,
  stock: number,
  keyFor: (idx: number, itemId: string) => string
): Promise<void> {
  const item = await allocationService.createInventory({
    name: `Bench-${name}-${requests}-${Date.now()}`,
    available_stock: stock,
    currency: "USD",
  });

  const latencies: number[] = [];
  const start = performance.now();

  const results = await Promise.allSettled(
    Array.from({ length: requests }, async (_, idx) => {
      const t0 = performance.now();
      try {
        return await allocationService.allocate(
          { inventory_id: item.id, user_id: `bench-user-${idx}`, amount: 1 },
          keyFor(idx, item.id)
        );
      } finally {
        latencies.push(performance.now() - t0);
      }
    })
  );

  const elapsedMs = performance.now() - start;
  const fulfilled = results.filter((r) => r.status === "fulfilled").length;
  const rejected = results.filter((r) => r.status === "rejected").length;
  const finalItem = await allocationService.getInventoryById(item.id);

  latencies.sort((a, b) => a - b);
  const rps = (requests / (elapsedMs / 1000)).toFixed(1);
  const oversells = Math.max(0, finalItem.reserved_stock - stock);

  console.log(`\n=== ${name} (${requests} concurrent, stock=${stock}) ===`);
  console.log(`Fulfilled:  ${fulfilled}`);
  console.log(`Rejected:   ${rejected}`);
  console.log(`Available:  ${finalItem.available_stock}`);
  console.log(`Reserved:   ${finalItem.reserved_stock}`);
  console.log(`Oversells:  ${oversells}`);
  console.log(`Duration:   ${elapsedMs.toFixed(1)} ms`);
  console.log(`Throughput: ${rps} req/s`);
  console.log(
    `Latency:    p50=${percentile(latencies, 50).toFixed(1)}ms p95=${percentile(latencies, 95).toFixed(1)}ms p99=${percentile(latencies, 99).toFixed(1)}ms`
  );

  if (oversells > 0 || finalItem.available_stock < 0) {
    throw new Error(`${name} (${requests}): oversell detected (oversells=${oversells})`);
  }
}

async function main(): Promise<void> {
  await runMigrations();
  await redisClient.connect();
  try {
    for (const requests of TIERS) {
      await runScenario("unique-keys", requests, INITIAL_STOCK, (idx, itemId) => `bench-u-${itemId}-${idx}`);
      await runScenario("same-key-idempotency", requests, INITIAL_STOCK, (_idx, itemId) => `bench-same-${itemId}`);
    }
  } finally {
    await pgPool.end();
    redisClient.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

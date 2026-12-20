import { pgPool } from "./postgres";

const SEED_ITEMS = [
  { name: "GPU Compute Cluster — H100 Node", available_stock: 100, currency: "USD" },
  { name: "Treasury Liquidity Pool — Primary", available_stock: 50000, currency: "USD" },
  { name: "Limited Edition Hardware SKU-409", available_stock: 25, currency: "USD" },
];

export async function seedDatabase(): Promise<void> {
  for (const item of SEED_ITEMS) {
    const existing = await pgPool.query(
      "SELECT id FROM physical_inventory WHERE name = $1 LIMIT 1",
      [item.name]
    );
    if (existing.rows.length === 0) {
      await pgPool.query(
        `INSERT INTO physical_inventory (name, available_stock, reserved_stock, currency)
         VALUES ($1, $2, 0, $3)`,
        [item.name, item.available_stock, item.currency]
      );
      console.log(`Seeded: ${item.name}`);
    } else {
      console.log(`Already exists: ${item.name}`);
    }
  }
}

if (require.main === module) {
  seedDatabase()
    .then(() => {
      console.log("Seed finished successfully");
      process.exit(0);
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}

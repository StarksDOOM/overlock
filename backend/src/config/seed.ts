import { pgPool } from "./postgres";

export interface SeedInventoryItem {
  id: string;
  name: string;
  available_stock: number;
  reserved_stock: number;
  currency: string;
}

export const DEMO_INVENTORY: SeedInventoryItem[] = [
  {
    id: "11111111-1111-4111-8111-111111111101",
    name: "Regional Dispatch Pool — Newark Hub",
    available_stock: 250,
    reserved_stock: 0,
    currency: "USD",
  },
  {
    id: "11111111-1111-4111-8111-111111111102",
    name: "Priority Fleet Capacity — NYC Metro",
    available_stock: 48,
    reserved_stock: 0,
    currency: "USD",
  },
  {
    id: "11111111-1111-4111-8111-111111111103",
    name: "Escrow Settlement Reserve — USD Clearing",
    available_stock: 125000,
    reserved_stock: 0,
    currency: "USD",
  },
  {
    id: "11111111-1111-4111-8111-111111111104",
    name: "Cross-Border Liquidity Pool — EUR",
    available_stock: 40000,
    reserved_stock: 0,
    currency: "EUR",
  },
];

export async function runSeed(): Promise<number> {
  const client = await pgPool.connect();
  try {
    await client.query("BEGIN");
    let inserted = 0;

    for (const item of DEMO_INVENTORY) {
      const result = await client.query(
        `INSERT INTO physical_inventory (id, name, available_stock, reserved_stock, currency)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO NOTHING`,
        [item.id, item.name, item.available_stock, item.reserved_stock, item.currency]
      );
      inserted += result.rowCount ?? 0;
    }

    await client.query("COMMIT");
    console.log(`Seed complete: ${inserted} new row(s) inserted (${DEMO_INVENTORY.length} total defined)`);
    return inserted;
  } catch (err: unknown) {
    await client.query("ROLLBACK");
    const message = err instanceof Error ? err.message : String(err);
    console.error("Seed execution failed:", message);
    throw err;
  } finally {
    client.release();
  }
}

// Allow direct execution
if (require.main === module) {
  runSeed()
    .then(() => {
      console.log("Seed script finished successfully");
      process.exit(0);
    })
    .catch((err) => {
      console.error("Seed script failed:", err);
      process.exit(1);
    });
}

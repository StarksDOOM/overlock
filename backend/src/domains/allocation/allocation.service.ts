import { pgPool } from "../../config/postgres";
import { HttpError } from "../../errors/http-error";
import { broadcastEvent } from "../../realtime/ws.server";
import { anomalyService } from "../telemetry/anomaly.service";
import {
  AllocateRequest,
  AllocationRecord,
  AllocationResult,
  AllocationStatus,
  CreateInventoryRequest,
  InventoryItem,
  LedgerAuditSnapshot,
} from "./allocation.types";
import { idempotencyService } from "./idempotency.service";

function toNumber(value: string | number): number {
  return typeof value === "number" ? value : Number(value);
}

function mapInventory(row: Record<string, unknown>): InventoryItem {
  return {
    id: String(row.id),
    name: String(row.name),
    available_stock: toNumber(row.available_stock as string | number),
    reserved_stock: toNumber(row.reserved_stock as string | number),
    currency: String(row.currency),
    created_at: new Date(row.created_at as string | Date).toISOString(),
    updated_at: new Date(row.updated_at as string | Date).toISOString(),
  };
}

function mapAllocation(row: Record<string, unknown>): AllocationRecord {
  return {
    id: String(row.id),
    inventory_id: String(row.inventory_id),
    user_id: String(row.user_id),
    amount: toNumber(row.amount as string | number),
    status: String(row.status) as AllocationStatus,
    created_at: new Date(row.created_at as string | Date).toISOString(),
    updated_at: new Date(row.updated_at as string | Date).toISOString(),
  };
}

export class AllocationService {
  public async listInventory(): Promise<InventoryItem[]> {
    const { rows } = await pgPool.query(
      "SELECT * FROM physical_inventory ORDER BY created_at DESC"
    );
    return rows.map(mapInventory);
  }

  public async getInventoryById(id: string): Promise<InventoryItem> {
    const { rows } = await pgPool.query(
      "SELECT * FROM physical_inventory WHERE id = $1",
      [id]
    );
    if (rows.length === 0) {
      throw new HttpError(404, "INVENTORY_NOT_FOUND", `Inventory item ${id} not found`);
    }
    return mapInventory(rows[0]);
  }

  public async createInventory(req: CreateInventoryRequest): Promise<InventoryItem> {
    if (!req.name || !req.name.trim()) {
      throw new HttpError(400, "INVALID_NAME", "Inventory name is required");
    }
    if (req.available_stock < 0) {
      throw new HttpError(400, "INVALID_STOCK", "Initial stock cannot be negative");
    }

    const currency = (req.currency ?? "USD").toUpperCase();
    const { rows } = await pgPool.query(
      `INSERT INTO physical_inventory (name, available_stock, reserved_stock, currency)
       VALUES ($1, $2, 0, $3)
       RETURNING *`,
      [req.name.trim(), req.available_stock, currency]
    );
    const item = mapInventory(rows[0]);
    broadcastEvent({
      type: "INVENTORY_CREATED",
      timestamp: new Date().toISOString(),
      payload: { inventory_id: item.id, name: item.name, available_stock: item.available_stock },
    });
    return item;
  }

  public async listAllocations(inventoryId?: string): Promise<AllocationRecord[]> {
    if (inventoryId) {
      const { rows } = await pgPool.query(
        "SELECT * FROM asset_allocations WHERE inventory_id = $1 ORDER BY created_at DESC LIMIT 200",
        [inventoryId]
      );
      return rows.map(mapAllocation);
    }
    const { rows } = await pgPool.query(
      "SELECT * FROM asset_allocations ORDER BY created_at DESC LIMIT 200"
    );
    return rows.map(mapAllocation);
  }

  public async allocate(
    req: AllocateRequest,
    idempotencyKey?: string
  ): Promise<AllocationResult> {
    if (req.amount <= 0) {
      throw new HttpError(400, "INVALID_AMOUNT", "Allocation amount must be positive");
    }
    if (!req.user_id || !req.user_id.trim()) {
      throw new HttpError(400, "INVALID_USER", "user_id is required");
    }

    const requestHash = idempotencyKey
      ? idempotencyService.hashRequest({
          inventory_id: req.inventory_id,
          user_id: req.user_id.trim(),
          amount: req.amount,
        })
      : undefined;
    let leaseToken: string | undefined;

    if (idempotencyKey && requestHash) {
      try {
        const existing = await idempotencyService.get<AllocationResult>(idempotencyKey);
        if (existing) {
          if (existing.requestHash && existing.requestHash !== requestHash) {
            throw new HttpError(
              409,
              "IDEMPOTENCY_KEY_REUSED",
              "X-Idempotency-Key was already used with a different request payload"
            );
          }
          if (existing.status === "COMPLETED" && existing.response) {
            broadcastEvent({
              type: "IDEMPOTENCY_HIT",
              timestamp: new Date().toISOString(),
              payload: { idempotency_key: idempotencyKey, inventory_id: req.inventory_id },
            });
            return { ...existing.response, idempotent_replay: true };
          }
          throw new HttpError(
            409,
            "IDEMPOTENCY_IN_PROGRESS",
            "A request with this X-Idempotency-Key is currently being processed"
          );
        }

        const acquiredToken = await idempotencyService.acquire(idempotencyKey, requestHash);
        if (!acquiredToken) {
          throw new HttpError(
            409,
            "IDEMPOTENCY_CONFLICT",
            "Concurrent duplicate request detected for this X-Idempotency-Key"
          );
        }
        leaseToken = acquiredToken;
      } catch (err) {
        if (err instanceof HttpError) {
          throw err;
        }
        // Redis is a fast-path cache/lease; fall through to durable Postgres idempotency
      }
    }

    const client = await pgPool.connect();
    let committed = false;
    try {
      await client.query("BEGIN");

      if (idempotencyKey && requestHash) {
        const inserted = await client.query(
          `INSERT INTO idempotency_keys (key, request_hash, status)
           VALUES ($1, $2, 'PROCESSING')
           ON CONFLICT (key) DO NOTHING
           RETURNING key`,
          [idempotencyKey, requestHash]
        );

        if (inserted.rows.length === 0) {
          const existingRowRes = await client.query(
            "SELECT * FROM idempotency_keys WHERE key = $1 FOR UPDATE",
            [idempotencyKey]
          );
          const existingRow = existingRowRes.rows[0];
          if (existingRow && String(existingRow.request_hash).trim() !== requestHash) {
            throw new HttpError(
              409,
              "IDEMPOTENCY_KEY_REUSED",
              "X-Idempotency-Key was already used with a different request payload"
            );
          }
          if (existingRow && existingRow.status === "COMPLETED" && existingRow.response) {
            await client.query("COMMIT");
            committed = true;
            const replayResult = {
              ...(existingRow.response as AllocationResult),
              idempotent_replay: true,
            };
            try {
              await idempotencyService.storeResponse(
                idempotencyKey,
                existingRow.response as AllocationResult,
                requestHash,
                leaseToken
              );
            } catch {
              // Durable response is already in Postgres
            }
            broadcastEvent({
              type: "IDEMPOTENCY_HIT",
              timestamp: new Date().toISOString(),
              payload: { idempotency_key: idempotencyKey, inventory_id: req.inventory_id },
            });
            return replayResult;
          }
          throw new HttpError(
            409,
            "IDEMPOTENCY_IN_PROGRESS",
            "A request with this X-Idempotency-Key is currently being processed"
          );
        }
      }

      // Row-level exclusive lock prevents lost updates and double-allocations
      const invResult = await client.query(
        "SELECT * FROM physical_inventory WHERE id = $1 FOR UPDATE",
        [req.inventory_id]
      );

      if (invResult.rows.length === 0) {
        throw new HttpError(
          404,
          "INVENTORY_NOT_FOUND",
          `Inventory item ${req.inventory_id} not found`
        );
      }

      const currentStock = toNumber(invResult.rows[0].available_stock);
      if (currentStock < req.amount) {
        anomalyService.record("INSUFFICIENT_STOCK", {
          inventory_id: req.inventory_id,
          requested: req.amount,
          available: currentStock,
          user_id: req.user_id,
        });
        broadcastEvent({
          type: "ALLOCATION_FAILED",
          timestamp: new Date().toISOString(),
          payload: {
            inventory_id: req.inventory_id,
            user_id: req.user_id,
            amount: req.amount,
            available: currentStock,
            reason: "INSUFFICIENT_STOCK",
          },
        });
        throw new HttpError(
          409,
          "INSUFFICIENT_STOCK",
          `Insufficient stock: requested ${req.amount}, available ${currentStock}`
        );
      }

      const updatedInv = await client.query(
        `UPDATE physical_inventory
         SET available_stock = available_stock - $1,
             reserved_stock = reserved_stock + $1,
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [req.amount, req.inventory_id]
      );

      const allocResult = await client.query(
        `INSERT INTO asset_allocations (inventory_id, user_id, amount, status)
         VALUES ($1, $2, $3, 'LOCKED')
         RETURNING *`,
        [req.inventory_id, req.user_id.trim(), req.amount]
      );

      const result: AllocationResult = {
        allocation: mapAllocation(allocResult.rows[0]),
        inventory: mapInventory(updatedInv.rows[0]),
        idempotent_replay: false,
      };

      if (idempotencyKey && requestHash) {
        await client.query(
          `UPDATE idempotency_keys
           SET status = 'COMPLETED',
               response = $2::jsonb,
               updated_at = NOW()
           WHERE key = $1`,
          [idempotencyKey, JSON.stringify(result)]
        );
      }

      await client.query("COMMIT");
      committed = true;

      if (idempotencyKey && requestHash) {
        try {
          await idempotencyService.storeResponse(
            idempotencyKey,
            result,
            requestHash,
            leaseToken
          );
        } catch {
          // Best-effort cache warm; Postgres holds the authoritative response
        }
      }

      broadcastEvent({
        type: "ALLOCATION_CREATED",
        timestamp: new Date().toISOString(),
        payload: {
          allocation_id: result.allocation.id,
          inventory_id: result.inventory.id,
          user_id: result.allocation.user_id,
          amount: result.allocation.amount,
          available_stock: result.inventory.available_stock,
          reserved_stock: result.inventory.reserved_stock,
        },
      });

      return result;
    } catch (err) {
      if (!committed) {
        await client.query("ROLLBACK");
        if (idempotencyKey) {
          try {
            await idempotencyService.release(idempotencyKey, leaseToken);
          } catch {
            // Best-effort lease release
          }
        }
      }
      throw err;
    } finally {
      client.release();
    }
  }

  public async settle(allocationId: string): Promise<AllocationResult> {
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN");

      const allocRes = await client.query(
        "SELECT * FROM asset_allocations WHERE id = $1 FOR UPDATE",
        [allocationId]
      );
      if (allocRes.rows.length === 0) {
        throw new HttpError(404, "ALLOCATION_NOT_FOUND", `Allocation ${allocationId} not found`);
      }

      const alloc = mapAllocation(allocRes.rows[0]);
      if (alloc.status !== "LOCKED") {
        throw new HttpError(
          409,
          "INVALID_STATE_TRANSITION",
          `Cannot settle allocation in status ${alloc.status}`
        );
      }

      const invRes = await client.query(
        `UPDATE physical_inventory
         SET reserved_stock = reserved_stock - $1,
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [alloc.amount, alloc.inventory_id]
      );

      const updatedAlloc = await client.query(
        `UPDATE asset_allocations
         SET status = 'SETTLED', updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [allocationId]
      );

      await client.query("COMMIT");

      const result: AllocationResult = {
        allocation: mapAllocation(updatedAlloc.rows[0]),
        inventory: mapInventory(invRes.rows[0]),
        idempotent_replay: false,
      };

      broadcastEvent({
        type: "ALLOCATION_SETTLED",
        timestamp: new Date().toISOString(),
        payload: {
          allocation_id: result.allocation.id,
          inventory_id: result.inventory.id,
          amount: result.allocation.amount,
        },
      });

      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  public async release(allocationId: string): Promise<AllocationResult> {
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN");

      const allocRes = await client.query(
        "SELECT * FROM asset_allocations WHERE id = $1 FOR UPDATE",
        [allocationId]
      );
      if (allocRes.rows.length === 0) {
        throw new HttpError(404, "ALLOCATION_NOT_FOUND", `Allocation ${allocationId} not found`);
      }

      const alloc = mapAllocation(allocRes.rows[0]);
      if (alloc.status !== "LOCKED") {
        throw new HttpError(
          409,
          "INVALID_STATE_TRANSITION",
          `Cannot release allocation in status ${alloc.status}`
        );
      }

      const invRes = await client.query(
        `UPDATE physical_inventory
         SET available_stock = available_stock + $1,
             reserved_stock = reserved_stock - $1,
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [alloc.amount, alloc.inventory_id]
      );

      const updatedAlloc = await client.query(
        `UPDATE asset_allocations
         SET status = 'FAILED', updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [allocationId]
      );

      await client.query("COMMIT");

      const result: AllocationResult = {
        allocation: mapAllocation(updatedAlloc.rows[0]),
        inventory: mapInventory(invRes.rows[0]),
        idempotent_replay: false,
      };

      broadcastEvent({
        type: "ALLOCATION_RELEASED",
        timestamp: new Date().toISOString(),
        payload: {
          allocation_id: result.allocation.id,
          inventory_id: result.inventory.id,
          amount: result.allocation.amount,
        },
      });

      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  public async getLedgerAudit(): Promise<LedgerAuditSnapshot> {
    const [invAgg, allocAgg, negCheck] = await Promise.all([
      pgPool.query(`
        SELECT
          COUNT(*)::int AS total_items,
          COALESCE(SUM(available_stock), 0) AS total_available,
          COALESCE(SUM(reserved_stock), 0) AS total_reserved
        FROM physical_inventory
      `),
      pgPool.query(`
        SELECT status, COUNT(*)::int AS count
        FROM asset_allocations
        GROUP BY status
      `),
      pgPool.query(`
        SELECT COUNT(*)::int AS violations
        FROM physical_inventory
        WHERE available_stock < 0 OR reserved_stock < 0
      `),
    ]);

    const byStatus: Record<AllocationStatus, number> = {
      PENDING: 0,
      LOCKED: 0,
      SETTLED: 0,
      FAILED: 0,
    };
    let totalAllocations = 0;
    for (const row of allocAgg.rows) {
      const status = row.status as AllocationStatus;
      const count = Number(row.count);
      if (status in byStatus) {
        byStatus[status] = count;
        totalAllocations += count;
      }
    }

    return {
      timestamp: new Date().toISOString(),
      total_inventory_items: Number(invAgg.rows[0].total_items),
      total_available_stock: toNumber(invAgg.rows[0].total_available),
      total_reserved_stock: toNumber(invAgg.rows[0].total_reserved),
      total_allocations: totalAllocations,
      allocations_by_status: byStatus,
      negative_stock_violations: Number(negCheck.rows[0].violations),
    };
  }
}

export const allocationService = new AllocationService();

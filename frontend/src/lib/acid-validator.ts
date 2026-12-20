export interface AuditSnapshot {
  timestamp: string;
  total_inventory_items: number;
  total_available_stock: number;
  total_reserved_stock: number;
  total_allocations: number;
  allocations_by_status: {
    PENDING: number;
    LOCKED: number;
    SETTLED: number;
    FAILED: number;
  };
  negative_stock_violations: number;
}

export interface AcidCheckResult {
  id: string;
  name: string;
  property: "Atomicity" | "Consistency" | "Isolation" | "Durability";
  passed: boolean;
  detail: string;
}

/**
 * Runs all 7 ledger invariant sanity checks comparing a before/after snapshot.
 * These verify observable ledger invariants, not formal ACID transaction proofs.
 */
export function runAcidChecks(
  before: AuditSnapshot,
  after: AuditSnapshot,
  expectedSettledDelta = 0
): AcidCheckResult[] {
  const beforeTotal = before.total_available_stock + before.total_reserved_stock;
  const afterTotal = after.total_available_stock + after.total_reserved_stock;
  const allocDelta = after.total_allocations - before.total_allocations;
  const statusSum =
    after.allocations_by_status.PENDING +
    after.allocations_by_status.LOCKED +
    after.allocations_by_status.SETTLED +
    after.allocations_by_status.FAILED;

  return [
    {
      id: "no-negative-stock",
      name: "Non-negative stock constraint",
      property: "Consistency",
      passed: after.negative_stock_violations === 0,
      detail: `Violations detected: ${after.negative_stock_violations}`,
    },
    {
      id: "stock-conservation",
      name: "Stock conservation law",
      property: "Atomicity",
      passed: Math.abs(afterTotal + expectedSettledDelta - beforeTotal) < 0.0001,
      detail: `Before: ${beforeTotal}, After: ${afterTotal}, Settled delta: ${expectedSettledDelta}`,
    },
    {
      id: "monotonic-allocations",
      name: "Monotonic allocation journal",
      property: "Durability",
      passed: allocDelta >= 0,
      detail: `Allocation count delta: ${allocDelta}`,
    },
    {
      id: "status-partition-complete",
      name: "Status partition completeness",
      property: "Consistency",
      passed: statusSum === after.total_allocations,
      detail: `Sum by status: ${statusSum} vs total: ${after.total_allocations}`,
    },
    {
      id: "reserved-non-negative",
      name: "Non-negative reserved stock",
      property: "Consistency",
      passed: after.total_reserved_stock >= 0,
      detail: `Reserved stock: ${after.total_reserved_stock}`,
    },
    {
      id: "inventory-count-stable",
      name: "Inventory cardinality preserved",
      property: "Isolation",
      passed: after.total_inventory_items >= before.total_inventory_items,
      detail: `Items before: ${before.total_inventory_items}, after: ${after.total_inventory_items}`,
    },
    {
      id: "timestamp-ordered",
      name: "Causal snapshot ordering",
      property: "Durability",
      passed: new Date(after.timestamp).getTime() >= new Date(before.timestamp).getTime(),
      detail: `${before.timestamp} → ${after.timestamp}`,
    },
  ];
}

import { runAcidChecks, AuditSnapshot } from "../src/lib/acid-validator";

function makeSnapshot(overrides: Partial<AuditSnapshot> = {}): AuditSnapshot {
  return {
    timestamp: "2026-12-20T12:00:00.000Z",
    total_inventory_items: 2,
    total_available_stock: 100,
    total_reserved_stock: 0,
    total_allocations: 0,
    allocations_by_status: { PENDING: 0, LOCKED: 0, SETTLED: 0, FAILED: 0 },
    negative_stock_violations: 0,
    ...overrides,
  };
}

describe("runAcidChecks", () => {
  it("passes all 7 checks for a valid allocation transition", () => {
    const before = makeSnapshot();
    const after = makeSnapshot({
      timestamp: "2026-12-20T12:00:05.000Z",
      total_available_stock: 90,
      total_reserved_stock: 10,
      total_allocations: 1,
      allocations_by_status: { PENDING: 0, LOCKED: 1, SETTLED: 0, FAILED: 0 },
    });

    const results = runAcidChecks(before, after);
    expect(results).toHaveLength(7);
    expect(results.every((r) => r.passed)).toBe(true);
  });

  it("flags negative stock and stock conservation violations", () => {
    const before = makeSnapshot();
    const after = makeSnapshot({
      timestamp: "2026-12-20T12:00:05.000Z",
      total_available_stock: -5,
      total_reserved_stock: 0,
      negative_stock_violations: 1,
    });

    const results = runAcidChecks(before, after);
    const negCheck = results.find((r) => r.id === "no-negative-stock");
    const consCheck = results.find((r) => r.id === "stock-conservation");
    expect(negCheck?.passed).toBe(false);
    expect(consCheck?.passed).toBe(false);
  });
});

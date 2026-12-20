import { AnomalyService } from "../src/domains/telemetry/anomaly.service";

describe("AnomalyService", () => {
  it("records anomalies in LIFO order and summarizes by kind", () => {
    const service = new AnomalyService();
    service.record("INSUFFICIENT_STOCK", { inventory_id: "i1", requested: 10, available: 2 });
    service.record("HIGH_CONTENTION", { active_locks: 12 });
    service.record("INSUFFICIENT_STOCK", { inventory_id: "i1", requested: 5, available: 0 });

    const list = service.list(2);
    expect(list).toHaveLength(2);
    expect(list[0].kind).toBe("INSUFFICIENT_STOCK");
    expect(list[1].kind).toBe("HIGH_CONTENTION");

    const summary = service.summary();
    expect(summary.total).toBe(3);
    expect(summary.by_kind).toEqual({
      INSUFFICIENT_STOCK: 2,
      HIGH_CONTENTION: 1,
    });
  });

  it("clears recorded anomalies", () => {
    const service = new AnomalyService();
    service.record("MANUAL_NOTE", { note: "test" });
    service.clear();
    expect(service.list()).toHaveLength(0);
    expect(service.summary().total).toBe(0);
  });
});

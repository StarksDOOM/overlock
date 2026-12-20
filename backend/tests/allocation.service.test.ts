const mockQuery = jest.fn();
const mockRelease = jest.fn();
const mockConnect = jest.fn().mockResolvedValue({
  query: mockQuery,
  release: mockRelease,
});

jest.mock("../src/config/postgres", () => ({
  pgPool: {
    query: (...args: unknown[]) => mockQuery(...args),
    connect: () => mockConnect(),
  },
}));

jest.mock("../src/domains/allocation/idempotency.service", () => ({
  idempotencyService: {
    hashRequest: jest.fn(() => "req-hash-1"),
    get: jest.fn(),
    acquire: jest.fn(),
    storeResponse: jest.fn(),
    release: jest.fn(),
  },
}));

import { AllocationService } from "../src/domains/allocation/allocation.service";
import { idempotencyService } from "../src/domains/allocation/idempotency.service";

const mockIdemp = idempotencyService as jest.Mocked<typeof idempotencyService>;

describe("AllocationService", () => {
  const service = new AllocationService();

  beforeEach(() => {
    mockQuery.mockReset();
    mockRelease.mockReset();
    mockIdemp.hashRequest.mockReturnValue("req-hash-1");
    mockConnect.mockResolvedValue({ query: mockQuery, release: mockRelease });
  });

  it("rejects non-positive allocation amount", async () => {
    await expect(
      service.allocate({ inventory_id: "inv-1", user_id: "u1", amount: 0 })
    ).rejects.toThrow("Allocation amount must be positive");
  });

  it("returns cached response on idempotent replay without touching DB", async () => {
    const cached = {
      allocation: {
        id: "alloc-1",
        inventory_id: "inv-1",
        user_id: "u1",
        amount: 5,
        status: "LOCKED" as const,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      inventory: {
        id: "inv-1",
        name: "Test",
        available_stock: 95,
        reserved_stock: 5,
        currency: "USD",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      idempotent_replay: false,
    };
    mockIdemp.get.mockResolvedValue({
      status: "COMPLETED",
      requestHash: "req-hash-1",
      response: cached,
    });

    const result = await service.allocate(
      { inventory_id: "inv-1", user_id: "u1", amount: 5 },
      "idem-123"
    );

    expect(result.idempotent_replay).toBe(true);
    expect(result.allocation.id).toBe("alloc-1");
    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("rejects idempotency key reuse when request fingerprint differs", async () => {
    mockIdemp.get.mockResolvedValue({
      status: "COMPLETED",
      requestHash: "different-hash",
      response: {} as never,
    });

    await expect(
      service.allocate({ inventory_id: "inv-1", user_id: "u1", amount: 5 }, "idem-123")
    ).rejects.toThrow("X-Idempotency-Key was already used with a different request payload");
  });

  it("commits allocation and durable idempotency record inside transaction", async () => {
    const now = new Date().toISOString();
    mockIdemp.get.mockResolvedValue(null);
    mockIdemp.acquire.mockResolvedValue("tok-1");
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [{ key: "idem-new" }] }) // INSERT idempotency_keys
      .mockResolvedValueOnce({
        rows: [{ id: "inv-1", name: "Item", available_stock: "100", reserved_stock: "0", currency: "USD", created_at: now, updated_at: now }],
      }) // SELECT FOR UPDATE
      .mockResolvedValueOnce({
        rows: [{ id: "inv-1", name: "Item", available_stock: "90", reserved_stock: "10", currency: "USD", created_at: now, updated_at: now }],
      }) // UPDATE inventory
      .mockResolvedValueOnce({
        rows: [{ id: "alloc-1", inventory_id: "inv-1", user_id: "u1", amount: "10", status: "LOCKED", created_at: now, updated_at: now }],
      }) // INSERT allocation
      .mockResolvedValueOnce({ rows: [] }) // UPDATE idempotency_keys COMPLETED
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await service.allocate(
      { inventory_id: "inv-1", user_id: "u1", amount: 10 },
      "idem-new"
    );

    expect(result.allocation.status).toBe("LOCKED");
    expect(result.inventory.available_stock).toBe(90);
    expect(result.inventory.reserved_stock).toBe(10);
    expect(mockIdemp.storeResponse).toHaveBeenCalledWith(
      "idem-new",
      result,
      "req-hash-1",
      "tok-1"
    );
    expect(mockRelease).toHaveBeenCalled();
  });

  it("rolls back and releases idempotency lease on insufficient stock", async () => {
    const now = new Date().toISOString();
    mockIdemp.get.mockResolvedValue(null);
    mockIdemp.acquire.mockResolvedValue("tok-fail");
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [{ key: "idem-fail" }] }) // INSERT idempotency_keys
      .mockResolvedValueOnce({
        rows: [{ id: "inv-1", name: "Item", available_stock: "2", reserved_stock: "0", currency: "USD", created_at: now, updated_at: now }],
      }) // SELECT FOR UPDATE
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

    await expect(
      service.allocate({ inventory_id: "inv-1", user_id: "u1", amount: 10 }, "idem-fail")
    ).rejects.toThrow("Insufficient stock");

    expect(mockIdemp.release).toHaveBeenCalledWith("idem-fail", "tok-fail");
    expect(mockRelease).toHaveBeenCalled();
  });

  it("recovers completed response from PostgreSQL when Redis is stuck in PROCESSING", async () => {
    const saved = {
      allocation: {
        id: "alloc-recovered",
        inventory_id: "inv-1",
        user_id: "u1",
        amount: 5,
        status: "LOCKED" as const,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      inventory: {
        id: "inv-1",
        name: "Test",
        available_stock: 95,
        reserved_stock: 5,
        currency: "USD",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      idempotent_replay: false,
    };

    mockIdemp.get.mockResolvedValue({
      status: "PROCESSING",
      requestHash: "req-hash-1",
      token: "stale-tok",
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // INSERT ON CONFLICT DO NOTHING
      .mockResolvedValueOnce({
        rows: [{
          key: "idem-stale",
          request_hash: "req-hash-1",
          status: "COMPLETED",
          response: saved,
        }],
      }) // SELECT idempotency_keys FOR UPDATE
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await service.allocate(
      { inventory_id: "inv-1", user_id: "u1", amount: 5 },
      "idem-stale"
    );

    expect(result.idempotent_replay).toBe(true);
    expect(result.allocation.id).toBe("alloc-recovered");
    expect(mockIdemp.storeResponse).toHaveBeenCalledWith(
      "idem-stale",
      saved,
      "req-hash-1",
      undefined
    );
    expect(mockRelease).toHaveBeenCalled();
  });
});

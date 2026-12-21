import { DEMO_INVENTORY, runSeed } from "../src/config/seed";
import { pgPool } from "../src/config/postgres";

jest.mock("../src/config/postgres", () => ({
  pgPool: {
    connect: jest.fn(),
  },
}));

describe("seed script", () => {
  const mockQuery = jest.fn();
  const mockRelease = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (pgPool.connect as jest.Mock).mockResolvedValue({
      query: mockQuery,
      release: mockRelease,
    });
  });

  it("defines valid, 3-char currency demo inventory items with unique UUIDs", () => {
    const ids = new Set(DEMO_INVENTORY.map((i) => i.id));
    expect(ids.size).toBe(DEMO_INVENTORY.length);
    for (const item of DEMO_INVENTORY) {
      expect(item.available_stock).toBeGreaterThan(0);
      expect(item.reserved_stock).toBe(0);
      expect(item.currency).toHaveLength(3);
    }
  });

  it("inserts idempotently inside a transaction and commits", async () => {
    mockQuery.mockResolvedValue({ rowCount: 1 });

    const inserted = await runSeed();

    expect(inserted).toBe(DEMO_INVENTORY.length);
    expect(mockQuery).toHaveBeenCalledWith("BEGIN");
    expect(mockQuery).toHaveBeenCalledWith("COMMIT");
    expect(mockRelease).toHaveBeenCalledTimes(1);
    const insertCalls = mockQuery.mock.calls.filter(
      ([sql]) => typeof sql === "string" && sql.includes("ON CONFLICT (id) DO NOTHING")
    );
    expect(insertCalls).toHaveLength(DEMO_INVENTORY.length);
  });

  it("rolls back on query error and releases the client", async () => {
    mockQuery
      .mockResolvedValueOnce({}) // BEGIN
      .mockRejectedValueOnce(new Error("db error")) // INSERT
      .mockResolvedValueOnce({}); // ROLLBACK

    await expect(runSeed()).rejects.toThrow("db error");
    expect(mockQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });
});

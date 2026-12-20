import { apiClient, ApiError } from "../src/lib/api-client";

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

describe("apiClient error handling", () => {
  it("throws ApiError with code and message on non-OK JSON response", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        error: "INSUFFICIENT_STOCK",
        message: "Not enough stock",
      }),
    }) as unknown as typeof fetch;

    await expect(
      apiClient.allocate(
        { inventory_id: "i1", user_id: "u1", amount: 50 },
        { baseUrl: "http://example.test/api" }
      )
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 409,
      code: "INSUFFICIENT_STOCK",
      message: "Not enough stock",
    });
  });

  it("falls back to HTTP_ERROR on non-JSON error body", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error("not json");
      },
    }) as unknown as typeof fetch;

    await expect(apiClient.listInventory("http://example.test/api")).rejects.toBeInstanceOf(
      ApiError
    );
  });
});

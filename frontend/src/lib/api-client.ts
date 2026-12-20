import type { AuditSnapshot } from "./acid-validator";

export interface InventoryItem {
  id: string;
  name: string;
  available_stock: number;
  reserved_stock: number;
  currency: string;
  created_at: string;
  updated_at: string;
}

export interface AllocationResult {
  allocation: {
    id: string;
    inventory_id: string;
    user_id: string;
    amount: number;
    status: "PENDING" | "LOCKED" | "SETTLED" | "FAILED";
    created_at: string;
    updated_at: string;
  };
  inventory: InventoryItem;
  idempotent_replay: boolean;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";

async function request<T>(
  path: string,
  options: RequestInit = {},
  baseUrl = DEFAULT_BASE_URL
): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
  });

  if (!res.ok) {
    let code = "HTTP_ERROR";
    let message = `Request failed with status ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body.error) code = body.error;
      if (body.message) message = body.message;
    } catch {
      // ignore non-JSON error body
    }
    throw new ApiError(res.status, code, message);
  }

  return (await res.json()) as T;
}

export const apiClient = {
  listInventory(baseUrl?: string): Promise<InventoryItem[]> {
    return request<InventoryItem[]>("/v1/inventory", {}, baseUrl);
  },

  getAudit(baseUrl?: string): Promise<AuditSnapshot> {
    return request<AuditSnapshot>("/v1/audit", {}, baseUrl);
  },

  allocate(
    payload: { inventory_id: string; user_id: string; amount: number },
    options: { token?: string; idempotencyKey?: string; baseUrl?: string } = {}
  ): Promise<AllocationResult> {
    const headers: Record<string, string> = {};
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.idempotencyKey) headers["X-Idempotency-Key"] = options.idempotencyKey;

    return request<AllocationResult>(
      "/v1/allocations",
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      },
      options.baseUrl
    );
  },
};

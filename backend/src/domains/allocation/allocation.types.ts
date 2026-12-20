export type AllocationStatus = "PENDING" | "LOCKED" | "SETTLED" | "FAILED";

export interface InventoryItem {
  id: string;
  name: string;
  available_stock: number;
  reserved_stock: number;
  currency: string;
  created_at: string;
  updated_at: string;
}

export interface AllocationRecord {
  id: string;
  inventory_id: string;
  user_id: string;
  amount: number;
  status: AllocationStatus;
  created_at: string;
  updated_at: string;
}

export interface CreateInventoryRequest {
  name: string;
  available_stock: number;
  currency?: string;
}

export interface AllocateRequest {
  inventory_id: string;
  user_id: string;
  amount: number;
}

export interface AllocationResult {
  allocation: AllocationRecord;
  inventory: InventoryItem;
  idempotent_replay: boolean;
}

export interface LedgerAuditSnapshot {
  timestamp: string;
  total_inventory_items: number;
  total_available_stock: number;
  total_reserved_stock: number;
  total_allocations: number;
  allocations_by_status: Record<AllocationStatus, number>;
  negative_stock_violations: number;
}

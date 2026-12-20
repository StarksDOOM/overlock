-- Strengthen database ledger invariants
ALTER TABLE physical_inventory
  ADD CONSTRAINT chk_reserved_stock_non_negative CHECK (reserved_stock >= 0);

ALTER TABLE asset_allocations
  ADD CONSTRAINT chk_allocation_amount_positive CHECK (amount > 0);

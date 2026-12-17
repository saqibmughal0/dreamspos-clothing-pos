-- Additive, non-destructive nullable price snapshot column on stock_transfer_items.
-- Preserves all existing stock transfer records (historical rows remain NULL).
ALTER TABLE `stock_transfer_items`
  ADD COLUMN `unit_price` DECIMAL(14, 4) NULL;

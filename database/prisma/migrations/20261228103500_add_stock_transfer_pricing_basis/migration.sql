-- Additive, non-destructive migration for Stock Transfer Pricing Control.
-- Preserves all existing stock_transfers and stock_transfer_items records.
-- Historical transfers remain NULL for pricing_basis / applied_pricing_category so they are never mislabeled.

ALTER TABLE `stock_transfers`
  ADD COLUMN `pricing_basis` VARCHAR(191) NULL;

ALTER TABLE `stock_transfer_items`
  ADD COLUMN `applied_pricing_category` VARCHAR(191) NULL;

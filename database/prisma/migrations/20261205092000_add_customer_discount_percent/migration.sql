-- Additive migration: Customer-based automatic discount system (Percentage % or Fixed Rs)
-- Preserves all existing customers (default PERCENTAGE / 0.00) and historical sales (NULL snapshot).

ALTER TABLE `customers`
  ADD COLUMN `discount_type` VARCHAR(191) NOT NULL DEFAULT 'PERCENTAGE',
  ADD COLUMN `discount_percent` DECIMAL(14, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE `sales`
  ADD COLUMN `customer_discount_type` VARCHAR(191) NULL,
  ADD COLUMN `customer_discount_percent` DECIMAL(14, 2) NULL;

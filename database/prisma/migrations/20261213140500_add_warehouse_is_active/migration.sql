-- Additive non-destructive migration: add persisted Active/Inactive status to warehouses
ALTER TABLE `warehouses` ADD COLUMN `is_active` BOOLEAN NOT NULL DEFAULT true;

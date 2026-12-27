-- Add explicit business transaction date (`sale_date`) to `sales`
-- while preserving `created_at` as the immutable system audit timestamp.
ALTER TABLE `sales`
  ADD COLUMN `sale_date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

UPDATE `sales` SET `sale_date` = `created_at`;

CREATE INDEX `sales_company_id_sale_date_idx` ON `sales`(`company_id`, `sale_date`);

-- Add explicit business movement date (`movement_date`) to `stock_movements`
-- while preserving `created_at` as the immutable system audit timestamp.
ALTER TABLE `stock_movements`
  ADD COLUMN `movement_date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

UPDATE `stock_movements` SET `movement_date` = `created_at`;

-- Seed the explicit `sales.backdate` permission in `permissions` so administrators
-- can optionally grant backdated sale entry to Cashiers via Roles & Permissions.
INSERT IGNORE INTO `permissions` (`id`, `slug`, `module`, `description`)
VALUES (
  UUID(),
  'sales.backdate',
  'Sales',
  'Allow creating backdated sales with a previous Sale Date'
);

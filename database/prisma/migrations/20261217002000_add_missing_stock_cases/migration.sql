-- Additive, non-destructive schema update for Missing Stock module and cashier receipt identity.
-- Preserves all existing stock transfer, receipt, and inventory records.

ALTER TABLE `stock_transfer_items`
  ADD COLUMN `missing_reported_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000;

ALTER TABLE `stock_transfer_receipts`
  ADD COLUMN `received_by_name` VARCHAR(191) NULL;

CREATE TABLE `missing_stock_cases` (
  `id` VARCHAR(191) NOT NULL,
  `case_number` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `transfer_id` VARCHAR(191) NOT NULL,
  `transfer_item_id` VARCHAR(191) NOT NULL,
  `receipt_id` VARCHAR(191) NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `from_warehouse_id` VARCHAR(191) NOT NULL,
  `to_warehouse_id` VARCHAR(191) NOT NULL,
  `transferred_qty` DECIMAL(14, 4) NOT NULL,
  `received_qty` DECIMAL(14, 4) NOT NULL,
  `missing_qty` DECIMAL(14, 4) NOT NULL,
  `resolved_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `reported_by_id` VARCHAR(191) NULL,
  `reported_by_name` VARCHAR(191) NULL,
  `reported_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `remarks` TEXT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
  `resolution_type` VARCHAR(191) NULL,
  `resolved_by_id` VARCHAR(191) NULL,
  `resolved_by_name` VARCHAR(191) NULL,
  `resolved_at` DATETIME(3) NULL,
  `resolution_remarks` TEXT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  UNIQUE INDEX `missing_stock_cases_case_number_key`(`case_number`),
  INDEX `missing_stock_cases_company_id_status_idx`(`company_id`, `status`),
  INDEX `missing_stock_cases_transfer_id_idx`(`transfer_id`),
  INDEX `missing_stock_cases_reported_at_idx`(`reported_at`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `missing_stock_cases`
  ADD CONSTRAINT `missing_stock_cases_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `missing_stock_cases_transfer_id_fkey` FOREIGN KEY (`transfer_id`) REFERENCES `stock_transfers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `missing_stock_cases_transfer_item_id_fkey` FOREIGN KEY (`transfer_item_id`) REFERENCES `stock_transfer_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `missing_stock_cases_receipt_id_fkey` FOREIGN KEY (`receipt_id`) REFERENCES `stock_transfer_receipts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `missing_stock_cases_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `missing_stock_cases_from_warehouse_id_fkey` FOREIGN KEY (`from_warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `missing_stock_cases_to_warehouse_id_fkey` FOREIGN KEY (`to_warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

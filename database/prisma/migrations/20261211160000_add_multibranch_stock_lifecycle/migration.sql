-- Additive Multi-Branch Stock Lifecycle, Receiving, Audits, Damaged Stock & In-App Notifications
-- Strictly non-destructive: preserves all existing stock_transfers, stock_balances, stock_movements, products, sales, and users.

ALTER TABLE `stock_movements`
  ADD COLUMN `previous_quantity` DECIMAL(14, 4) NULL,
  ADD COLUMN `resulting_quantity` DECIMAL(14, 4) NULL,
  ADD COLUMN `stock_bucket` VARCHAR(191) NULL,
  ADD COLUMN `performed_by_id` VARCHAR(191) NULL;

ALTER TABLE `stock_transfers`
  ADD COLUMN `dispatched_at` DATETIME(3) NULL,
  ADD COLUMN `dispatched_by_id` VARCHAR(191) NULL,
  ADD COLUMN `expected_arrival_at` DATETIME(3) NULL,
  ADD COLUMN `completed_at` DATETIME(3) NULL;

ALTER TABLE `stock_transfer_items`
  ADD COLUMN `dispatched_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN `received_sellable_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN `received_damaged_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN `missing_resolved_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000;

CREATE TABLE `stock_transfer_receipts` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `transfer_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `receipt_number` VARCHAR(191) NOT NULL,
  `received_by_id` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  `has_discrepancy` BOOLEAN NOT NULL DEFAULT false,
  `discrepancy_status` VARCHAR(191) NOT NULL DEFAULT 'NONE',
  `discrepancy_resolution` TEXT NULL,
  `resolved_by_id` VARCHAR(191) NULL,
  `resolved_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `stock_transfer_receipts_receipt_number_key`(`receipt_number`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `stock_transfer_receipt_items` (
  `id` VARCHAR(191) NOT NULL,
  `receipt_id` VARCHAR(191) NOT NULL,
  `transfer_item_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `actual_received_qty` DECIMAL(14, 4) NOT NULL,
  `damaged_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `accepted_sellable_qty` DECIMAL(14, 4) NOT NULL,
  `missing_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `remarks` TEXT NULL,

  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `stock_counts` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `audit_number` VARCHAR(191) NOT NULL,
  `count_type` VARCHAR(191) NOT NULL DEFAULT 'FULL',
  `status` VARCHAR(191) NOT NULL DEFAULT 'DRAFT',
  `counted_by_id` VARCHAR(191) NULL,
  `approved_by_id` VARCHAR(191) NULL,
  `linked_transfer_id` VARCHAR(191) NULL,
  `linked_adjustment_id` VARCHAR(191) NULL,
  `baseline_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `notes` TEXT NULL,
  `approved_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  UNIQUE INDEX `stock_counts_audit_number_key`(`audit_number`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `stock_count_items` (
  `id` VARCHAR(191) NOT NULL,
  `stock_count_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `system_qty` DECIMAL(14, 4) NOT NULL,
  `physical_qty` DECIMAL(14, 4) NOT NULL,
  `shortage_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `excess_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `variance` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `remarks` TEXT NULL,

  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `damaged_stocks` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `damage_number` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(14, 4) NOT NULL,
  `remaining_qty` DECIMAL(14, 4) NOT NULL,
  `source` VARCHAR(191) NOT NULL DEFAULT 'WAREHOUSE',
  `reason` VARCHAR(191) NOT NULL,
  `description` TEXT NULL,
  `image_url` VARCHAR(191) NULL,
  `linked_transfer_id` VARCHAR(191) NULL,
  `linked_return_id` VARCHAR(191) NULL,
  `reported_by_id` VARCHAR(191) NULL,
  `proposed_action` VARCHAR(191) NOT NULL DEFAULT 'HOLD_FOR_INSPECTION',
  `approval_status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
  `resolution_status` VARCHAR(191) NOT NULL DEFAULT 'OPEN',
  `resolved_by_id` VARCHAR(191) NULL,
  `resolved_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  UNIQUE INDEX `damaged_stocks_damage_number_key`(`damage_number`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `app_notifications` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `user_id` VARCHAR(191) NULL,
  `store_id` VARCHAR(191) NULL,
  `warehouse_id` VARCHAR(191) NULL,
  `event_type` VARCHAR(191) NOT NULL,
  `title` VARCHAR(191) NOT NULL,
  `message` TEXT NOT NULL,
  `reference_type` VARCHAR(191) NULL,
  `reference_id` VARCHAR(191) NULL,
  `transfer_number` VARCHAR(191) NULL,
  `action_url` VARCHAR(191) NULL,
  `metadata` TEXT NULL,
  `is_read` BOOLEAN NOT NULL DEFAULT false,
  `read_at` DATETIME(3) NULL,
  `delivery_channels` TEXT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  INDEX `app_notifications_company_id_user_id_is_read_idx`(`company_id`, `user_id`, `is_read`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `stock_transfer_receipts`
  ADD CONSTRAINT `stock_transfer_receipts_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `stock_transfer_receipts_transfer_id_fkey` FOREIGN KEY (`transfer_id`) REFERENCES `stock_transfers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `stock_transfer_receipts_warehouse_id_fkey` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `stock_transfer_receipt_items`
  ADD CONSTRAINT `stock_transfer_receipt_items_receipt_id_fkey` FOREIGN KEY (`receipt_id`) REFERENCES `stock_transfer_receipts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `stock_transfer_receipt_items_transfer_item_id_fkey` FOREIGN KEY (`transfer_item_id`) REFERENCES `stock_transfer_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `stock_transfer_receipt_items_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `stock_counts`
  ADD CONSTRAINT `stock_counts_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `stock_counts_warehouse_id_fkey` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `stock_count_items`
  ADD CONSTRAINT `stock_count_items_stock_count_id_fkey` FOREIGN KEY (`stock_count_id`) REFERENCES `stock_counts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `stock_count_items_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `damaged_stocks`
  ADD CONSTRAINT `damaged_stocks_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `damaged_stocks_warehouse_id_fkey` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `damaged_stocks_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `app_notifications`
  ADD CONSTRAINT `app_notifications_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

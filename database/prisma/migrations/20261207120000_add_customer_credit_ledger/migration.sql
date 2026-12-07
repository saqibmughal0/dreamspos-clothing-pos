-- Additive migration: Customer Credit, Outstanding Dues, Payment Collection, Customer Advance & Lifetime Ledger
-- Preserves all existing customers, sales, payments, returns, and inventory records with backward-compatible defaults.

ALTER TABLE `customers`
  ADD COLUMN `advance_balance` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN `allow_credit` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `payment_terms` VARCHAR(191) NULL,
  ADD COLUMN `default_due_days` INT NOT NULL DEFAULT 30,
  ADD COLUMN `block_credit_if_overdue` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `allow_credit_override` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `default_allocation_method` VARCHAR(191) NOT NULL DEFAULT 'FIFO',
  ADD COLUMN `credit_account_status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN `credit_notes` TEXT NULL;

ALTER TABLE `sales`
  ADD COLUMN `due_date` DATETIME(3) NULL;

CREATE TABLE `customer_payments` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `store_id` VARCHAR(191) NULL,
  `customer_id` VARCHAR(191) NOT NULL,
  `received_by_id` VARCHAR(191) NOT NULL,
  `receipt_number` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `amount` DECIMAL(14, 4) NOT NULL,
  `allocated_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `advance_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `payment_method` VARCHAR(191) NOT NULL,
  `allocation_method` VARCHAR(191) NOT NULL DEFAULT 'FIFO',
  `payment_date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `reference_number` VARCHAR(191) NULL,
  `cheque_number` VARCHAR(191) NULL,
  `cheque_status` VARCHAR(191) NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'POSTED',
  `previous_balance` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `new_balance` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `notes` TEXT NULL,
  `reversed_at` DATETIME(3) NULL,
  `reversed_by_id` VARCHAR(191) NULL,
  `reversal_reason` TEXT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `customer_payments_receipt_number_key`(`receipt_number`),
  UNIQUE INDEX `customer_payments_company_id_idempotency_key_key`(`company_id`, `idempotency_key`),
  INDEX `customer_payments_company_id_customer_id_payment_date_idx`(`company_id`, `customer_id`, `payment_date`),
  INDEX `customer_payments_company_id_status_payment_date_idx`(`company_id`, `status`, `payment_date`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `customer_payment_allocations` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `customer_payment_id` VARCHAR(191) NOT NULL,
  `sale_id` VARCHAR(191) NOT NULL,
  `amount` DECIMAL(14, 4) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  INDEX `customer_payment_allocations_company_id_sale_id_idx`(`company_id`, `sale_id`),
  INDEX `customer_payment_allocations_customer_payment_id_idx`(`customer_payment_id`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `customer_ledger_entries` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `store_id` VARCHAR(191) NULL,
  `customer_id` VARCHAR(191) NOT NULL,
  `created_by_id` VARCHAR(191) NULL,
  `entry_number` VARCHAR(191) NOT NULL,
  `entry_type` VARCHAR(191) NOT NULL,
  `source_type` VARCHAR(191) NOT NULL,
  `source_id` VARCHAR(191) NOT NULL,
  `reference_number` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `payment_method` VARCHAR(191) NULL,
  `description` TEXT NOT NULL,
  `debit` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `credit` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `running_balance` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `advance_delta` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `effective_date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `reversed_entry_id` VARCHAR(191) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `customer_ledger_entries_entry_number_key`(`entry_number`),
  UNIQUE INDEX `customer_ledger_entries_company_id_idempotency_key_key`(`company_id`, `idempotency_key`),
  INDEX `customer_ledger_entries_company_id_customer_id_effective_dat_idx`(`company_id`, `customer_id`, `effective_date`, `created_at`),
  INDEX `customer_ledger_entries_company_id_source_type_source_id_idx`(`company_id`, `source_type`, `source_id`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `customer_payments`
  ADD CONSTRAINT `customer_payments_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `customer_payments_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `customer_payments_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `customer_payments_received_by_id_fkey` FOREIGN KEY (`received_by_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `customer_payments_reversed_by_id_fkey` FOREIGN KEY (`reversed_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `customer_payment_allocations`
  ADD CONSTRAINT `customer_payment_allocations_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `customer_payment_allocations_customer_payment_id_fkey` FOREIGN KEY (`customer_payment_id`) REFERENCES `customer_payments`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `customer_payment_allocations_sale_id_fkey` FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `customer_ledger_entries`
  ADD CONSTRAINT `customer_ledger_entries_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `customer_ledger_entries_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `customer_ledger_entries_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `customer_ledger_entries_created_by_id_fkey` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

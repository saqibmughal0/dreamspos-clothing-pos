-- Safe additive migration: dedicated store-wise invoice presentation settings
-- and immutable invoice settings JSON snapshot on sales for historical protection
CREATE TABLE `store_invoice_settings` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `store_id` VARCHAR(191) NOT NULL,
  `store_address` TEXT NULL,
  `phone` VARCHAR(191) NULL,
  `whatsapp` VARCHAR(191) NULL,
  `email` VARCHAR(191) NULL,
  `website` VARCHAR(191) NULL,
  `logo` TEXT NULL,
  `receipt_header_message` TEXT NULL,
  `receipt_footer_message` TEXT NULL,
  `show_invoice_barcode` BOOLEAN NOT NULL DEFAULT true,
  `show_cashier_name` BOOLEAN NOT NULL DEFAULT true,
  `show_customer_name` BOOLEAN NOT NULL DEFAULT true,
  `policy_terms` TEXT NULL,
  `updated_by_id` VARCHAR(191) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  UNIQUE INDEX `store_invoice_settings_store_id_key`(`store_id`),
  INDEX `store_invoice_settings_company_id_idx`(`company_id`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `store_invoice_settings`
  ADD CONSTRAINT `store_invoice_settings_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `store_invoice_settings_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `store_invoice_settings_updated_by_id_fkey` FOREIGN KEY (`updated_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `sales`
  ADD COLUMN `invoice_settings_snapshot` TEXT NULL;

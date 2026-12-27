-- Additive migration: Dynamic Branch-Based Pricing Category Access Control
CREATE TABLE `branch_pricing_access_rules` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `store_id` VARCHAR(191) NOT NULL,
  `role_id` VARCHAR(191) NOT NULL,
  `allowed_categories` TEXT NOT NULL,
  `default_category` VARCHAR(191) NOT NULL DEFAULT 'WALK_IN',
  `is_active` BOOLEAN NOT NULL DEFAULT true,
  `updated_by_id` VARCHAR(191) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  UNIQUE INDEX `branch_pricing_access_rules_company_id_store_id_role_id_key`(`company_id`, `store_id`, `role_id`),
  INDEX `branch_pricing_access_rules_company_id_store_id_is_active_idx`(`company_id`, `store_id`, `is_active`),
  INDEX `branch_pricing_access_rules_company_id_role_id_is_active_idx`(`company_id`, `role_id`, `is_active`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `branch_pricing_access_rules`
  ADD CONSTRAINT `branch_pricing_access_rules_company_id_fkey`
    FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `branch_pricing_access_rules_store_id_fkey`
    FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `branch_pricing_access_rules_role_id_fkey`
    FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `branch_pricing_access_rules_updated_by_id_fkey`
    FOREIGN KEY (`updated_by_id`) REFERENCES `users`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

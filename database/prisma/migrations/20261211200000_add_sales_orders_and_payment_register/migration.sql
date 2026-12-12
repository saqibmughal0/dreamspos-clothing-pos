-- Additive Sales Orders, Stock Reservation & Customer Payment Register Linkage
-- Strictly non-destructive: preserves all existing sales, stock_balances, customer_payments, and users.

ALTER TABLE `stock_balances`
  ADD COLUMN `reserved_quantity` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000;

ALTER TABLE `customer_payments`
  ADD COLUMN `register_session_id` VARCHAR(191) NULL;

CREATE TABLE `sales_orders` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `store_id` VARCHAR(191) NOT NULL,
  `warehouse_id` VARCHAR(191) NOT NULL,
  `customer_id` VARCHAR(191) NULL,
  `salesperson_id` VARCHAR(191) NULL,
  `order_number` VARCHAR(191) NOT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'DRAFT',
  `order_date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `expected_delivery_date` DATETIME(3) NULL,
  `delivery_address` TEXT NULL,
  `customer_reference` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  `gross_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `item_discount_total` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `subtotal` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `discount_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `tax_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `total_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `advance_received` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `advance_applied` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `invoiced_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `confirmed_at` DATETIME(3) NULL,
  `cancelled_at` DATETIME(3) NULL,
  `cancel_reason` TEXT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  UNIQUE INDEX `sales_orders_order_number_key`(`order_number`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sales_order_items` (
  `id` VARCHAR(191) NOT NULL,
  `sales_order_id` VARCHAR(191) NOT NULL,
  `product_id` VARCHAR(191) NOT NULL,
  `ordered_qty` DECIMAL(14, 4) NOT NULL,
  `reserved_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `fulfilled_qty` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `unit_price` DECIMAL(14, 4) NOT NULL,
  `per_unit_discount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `discount_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `tax_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `line_total` DECIMAL(14, 4) NOT NULL,

  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sales_order_fulfillments` (
  `id` VARCHAR(191) NOT NULL,
  `company_id` VARCHAR(191) NOT NULL,
  `sales_order_id` VARCHAR(191) NOT NULL,
  `sale_id` VARCHAR(191) NOT NULL,
  `idempotency_key` VARCHAR(191) NULL,
  `fulfilled_by_id` VARCHAR(191) NULL,
  `advance_used` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  `notes` TEXT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `sales_order_fulfillments_idempotency_key_key`(`idempotency_key`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `sales_orders`
  ADD CONSTRAINT `sales_orders_company_id_fkey` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `sales_orders_store_id_fkey` FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `sales_orders_warehouse_id_fkey` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `sales_orders_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `sales_order_items`
  ADD CONSTRAINT `sales_order_items_sales_order_id_fkey` FOREIGN KEY (`sales_order_id`) REFERENCES `sales_orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT `sales_order_items_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `sales_order_fulfillments`
  ADD CONSTRAINT `sales_order_fulfillments_sales_order_id_fkey` FOREIGN KEY (`sales_order_id`) REFERENCES `sales_orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

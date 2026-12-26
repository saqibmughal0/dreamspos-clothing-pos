-- Additive, backward-compatible migration for Customer-Based Pricing & Discount Control
-- Reuses products.cost_price, products.selling_price (Retail / Walk-in), and customers.customer_type

ALTER TABLE `products`
  ADD COLUMN `super_wholesale_price` DECIMAL(14, 4) NULL,
  ADD COLUMN `wholesale_price` DECIMAL(14, 4) NULL;

ALTER TABLE `sales`
  ADD COLUMN `customer_pricing_category` VARCHAR(191) NULL;

ALTER TABLE `sale_items`
  ADD COLUMN `applied_pricing_category` VARCHAR(191) NULL,
  ADD COLUMN `default_unit_price` DECIMAL(14, 4) NULL,
  ADD COLUMN `min_permitted_unit_price` DECIMAL(14, 4) NULL,
  ADD COLUMN `allocated_overall_discount` DECIMAL(14, 4) NULL,
  ADD COLUMN `final_net_unit_price` DECIMAL(14, 4) NULL;

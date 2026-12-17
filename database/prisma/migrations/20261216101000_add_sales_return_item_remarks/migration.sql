-- Additive non-destructive migration: add optional free-text remarks column to sales_return_items
ALTER TABLE `sales_return_items` ADD COLUMN `remarks` TEXT NULL;

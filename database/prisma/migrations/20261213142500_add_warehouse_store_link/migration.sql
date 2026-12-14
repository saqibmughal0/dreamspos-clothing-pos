-- Additive non-destructive migration: link warehouses to optional store_id (NULL = Central / Unassigned Warehouse)
ALTER TABLE `warehouses` ADD COLUMN `store_id` VARCHAR(191) NULL;

CREATE INDEX `warehouses_store_id_idx` ON `warehouses`(`store_id`);

ALTER TABLE `warehouses`
  ADD CONSTRAINT `warehouses_store_id_fkey`
  FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

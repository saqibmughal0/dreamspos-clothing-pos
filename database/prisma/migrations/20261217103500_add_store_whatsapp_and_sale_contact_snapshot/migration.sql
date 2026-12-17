-- Safe additive migration: add optional WhatsApp number to stores
-- and immutable store contact snapshot columns to sales for historical invoice protection
ALTER TABLE `stores`
  ADD COLUMN `whatsapp` VARCHAR(191) NULL;

ALTER TABLE `sales`
  ADD COLUMN `store_address_snapshot` TEXT NULL,
  ADD COLUMN `store_phone_snapshot` VARCHAR(191) NULL,
  ADD COLUMN `store_whatsapp_snapshot` VARCHAR(191) NULL;

-- Additive migration for External Backup Upload & Safe Database Restore
ALTER TABLE `system_backups`
  ADD COLUMN `backup_name` VARCHAR(191) NULL AFTER `backup_reference`,
  ADD COLUMN `backup_source` VARCHAR(191) NOT NULL DEFAULT 'SYSTEM_GENERATED' AFTER `backup_type`,
  ADD COLUMN `backup_format` VARCHAR(191) NOT NULL DEFAULT 'SQL' AFTER `backup_source`,
  ADD COLUMN `scope_type` VARCHAR(191) NOT NULL DEFAULT 'COMPLETE' AFTER `backup_format`,
  ADD COLUMN `original_filename` VARCHAR(191) NULL AFTER `scope_type`,
  ADD COLUMN `original_database` VARCHAR(191) NULL AFTER `original_filename`,
  ADD COLUMN `original_environment` VARCHAR(191) NULL AFTER `original_database`,
  ADD COLUMN `external_sha256` VARCHAR(191) NULL AFTER `sha256_checksum`,
  ADD COLUMN `checksum_source` VARCHAR(191) NOT NULL DEFAULT 'INTERNAL' AFTER `external_sha256`,
  ADD COLUMN `is_encrypted` BOOLEAN NOT NULL DEFAULT false AFTER `checksum_source`,
  ADD COLUMN `restore_preview_json` LONGTEXT NULL AFTER `verification_notes`,
  ADD COLUMN `remarks` TEXT NULL AFTER `restore_preview_json`,
  ADD COLUMN `tested_at` DATETIME(3) NULL AFTER `verified_at`;

CREATE INDEX `system_backups_backup_source_created_at_idx` ON `system_backups`(`backup_source`, `created_at`);

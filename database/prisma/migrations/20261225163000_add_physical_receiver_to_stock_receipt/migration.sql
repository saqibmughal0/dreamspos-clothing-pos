-- Additive, backward-compatible migration: persist physical receiver details separately from authenticated POS recorder
ALTER TABLE `stock_transfer_receipts`
  ADD COLUMN `recorded_by_role` VARCHAR(191) NULL,
  ADD COLUMN `receiver_type` VARCHAR(191) NULL,
  ADD COLUMN `physical_receiver_name` VARCHAR(191) NULL,
  ADD COLUMN `physical_receiver_designation` VARCHAR(191) NULL;

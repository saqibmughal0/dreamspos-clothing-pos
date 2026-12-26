-- Additive migration: link cash expenses paid from an active POS cash register
-- to the exact store, cash register, and shift session without altering existing rows.

ALTER TABLE `expenses`
  ADD COLUMN `store_id` VARCHAR(191) NULL,
  ADD COLUMN `register_id` VARCHAR(191) NULL,
  ADD COLUMN `register_session_id` VARCHAR(191) NULL,
  ADD COLUMN `account_id` VARCHAR(191) NULL,
  ADD COLUMN `payment_source` VARCHAR(191) NULL,
  ADD COLUMN `cash_register_amount` DECIMAL(14, 4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN `status` VARCHAR(191) NOT NULL DEFAULT 'RECORDED';

CREATE INDEX `expenses_register_session_id_idx` ON `expenses`(`register_session_id`);
CREATE INDEX `expenses_store_id_idx` ON `expenses`(`store_id`);
CREATE INDEX `expenses_register_id_idx` ON `expenses`(`register_id`);

ALTER TABLE `expenses`
  ADD CONSTRAINT `expenses_store_id_fkey`
    FOREIGN KEY (`store_id`) REFERENCES `stores`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `expenses_register_id_fkey`
    FOREIGN KEY (`register_id`) REFERENCES `cash_registers`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `expenses_register_session_id_fkey`
    FOREIGN KEY (`register_session_id`) REFERENCES `cash_register_sessions`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `expenses_account_id_fkey`
    FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;

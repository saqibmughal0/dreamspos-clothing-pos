-- Additive, non-destructive migration: add explicit branch_scope column to users
-- Defaults to 'SINGLE_STORE' for all existing and future users (never converts existing unassigned users to CENTRAL).
-- 'CENTRAL' is strictly restricted by backend RBAC to authorized INVENTORY role users.
ALTER TABLE `users`
  ADD COLUMN `branch_scope` VARCHAR(191) NOT NULL DEFAULT 'SINGLE_STORE';

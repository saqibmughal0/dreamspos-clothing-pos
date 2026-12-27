import { Router } from "express";
import multer from "multer";
import { UserRole } from "@dreamspos/shared";
import { authenticate, requireGenuineSuperAdmin } from "../../middleware/auth";
import { versionControlController } from "./versionControl.controller";
import { MAX_BACKUP_UPLOAD_BYTES } from "./backupSecurity";

export const versionControlRouter = Router();

const backupUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_BACKUP_UPLOAD_BYTES,
    files: 2,
  },
});

versionControlRouter.use(authenticate);
// Entire Version Control module is strictly reserved for the genuine Super Admin.
versionControlRouter.use(requireGenuineSuperAdmin);

// Super Admin-only Version Control Overview & Release Viewing
versionControlRouter.get("/overview", versionControlController.getOverview);
versionControlRouter.get("/releases", versionControlController.listReleases);
versionControlRouter.get("/releases/whats-new", versionControlController.listWhatsNew);
versionControlRouter.get("/releases/:id", versionControlController.getReleaseById);

// Super Admin-only Release Management
versionControlRouter.post("/releases", versionControlController.createRelease);
versionControlRouter.put("/releases/:id", versionControlController.updateRelease);
versionControlRouter.post("/releases/:id/publish", versionControlController.publishRelease);
versionControlRouter.post("/releases/:id/archive", versionControlController.archiveRelease);
versionControlRouter.delete("/releases/:id", versionControlController.deleteRelease);

// Super Admin-only Backup & Restore
versionControlRouter.get("/backups", versionControlController.listBackups);
versionControlRouter.get("/backups/restore/history", versionControlController.listRestoreHistory);
versionControlRouter.post("/backups", versionControlController.createBackup);
versionControlRouter.post(
  "/backups/upload",
  backupUpload.fields([
    { name: "backupFile", maxCount: 1 },
    { name: "checksumFile", maxCount: 1 },
  ]),
  versionControlController.uploadBackup
);
versionControlRouter.get("/backups/:id", versionControlController.getBackupDetails);
versionControlRouter.post("/backups/:id/verify", versionControlController.verifyBackup);
versionControlRouter.post("/backups/:id/test-restore", versionControlController.testRestoreBackup);
versionControlRouter.get("/backups/:id/download", versionControlController.downloadBackup);
versionControlRouter.post("/backups/:id/restore/prepare", versionControlController.prepareRestore);
versionControlRouter.post("/backups/:id/restore/execute", versionControlController.executeRestore);
versionControlRouter.delete("/backups/:id", versionControlController.deleteBackup);

// Super Admin-only Settings Reset
versionControlRouter.get("/settings-reset/preview", versionControlController.getSettingsResetPreview);
versionControlRouter.post("/settings-reset/prepare", versionControlController.prepareSettingsReset);
versionControlRouter.post("/settings-reset/execute", versionControlController.executeSettingsReset);
versionControlRouter.get("/settings-reset/history", versionControlController.listSettingsResetHistory);

// Super Admin-only Factory Reset
versionControlRouter.get("/factory-reset/preview", versionControlController.getFactoryResetPreview);
versionControlRouter.post("/factory-reset/prepare", versionControlController.prepareFactoryReset);
versionControlRouter.post("/factory-reset/execute", versionControlController.executeFactoryReset);
versionControlRouter.get("/factory-reset/history", versionControlController.listFactoryResetHistory);

// Super Admin-only Maintenance Operation Progress
versionControlRouter.get("/operations/:id", versionControlController.getOperationStatus);

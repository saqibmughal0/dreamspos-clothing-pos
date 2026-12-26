import { Router } from "express";
import multer from "multer";
import { UserRole } from "@dreamspos/shared";
import { authenticate, requireRoles } from "../../middleware/auth";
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

const superAdminOnly = requireRoles([UserRole.SUPER_ADMIN]);

// Read-only Version Control endpoints (all authenticated roles)
versionControlRouter.get("/overview", versionControlController.getOverview);
versionControlRouter.get("/releases", versionControlController.listReleases);
versionControlRouter.get("/releases/whats-new", versionControlController.listWhatsNew);
versionControlRouter.get("/releases/:id", versionControlController.getReleaseById);

// Super Admin-only Release Management
versionControlRouter.post("/releases", superAdminOnly, versionControlController.createRelease);
versionControlRouter.put("/releases/:id", superAdminOnly, versionControlController.updateRelease);
versionControlRouter.post("/releases/:id/publish", superAdminOnly, versionControlController.publishRelease);
versionControlRouter.post("/releases/:id/archive", superAdminOnly, versionControlController.archiveRelease);
versionControlRouter.delete("/releases/:id", superAdminOnly, versionControlController.deleteRelease);

// Super Admin-only Backup & Restore
versionControlRouter.get("/backups", superAdminOnly, versionControlController.listBackups);
versionControlRouter.get("/backups/restore/history", superAdminOnly, versionControlController.listRestoreHistory);
versionControlRouter.post("/backups", superAdminOnly, versionControlController.createBackup);
versionControlRouter.post(
  "/backups/upload",
  superAdminOnly,
  backupUpload.fields([
    { name: "backupFile", maxCount: 1 },
    { name: "checksumFile", maxCount: 1 },
  ]),
  versionControlController.uploadBackup
);
versionControlRouter.get("/backups/:id", superAdminOnly, versionControlController.getBackupDetails);
versionControlRouter.post("/backups/:id/verify", superAdminOnly, versionControlController.verifyBackup);
versionControlRouter.post("/backups/:id/test-restore", superAdminOnly, versionControlController.testRestoreBackup);
versionControlRouter.get("/backups/:id/download", superAdminOnly, versionControlController.downloadBackup);
versionControlRouter.post("/backups/:id/restore/prepare", superAdminOnly, versionControlController.prepareRestore);
versionControlRouter.post("/backups/:id/restore/execute", superAdminOnly, versionControlController.executeRestore);
versionControlRouter.delete("/backups/:id", superAdminOnly, versionControlController.deleteBackup);

// Super Admin-only Settings Reset
versionControlRouter.get("/settings-reset/preview", superAdminOnly, versionControlController.getSettingsResetPreview);
versionControlRouter.post("/settings-reset/prepare", superAdminOnly, versionControlController.prepareSettingsReset);
versionControlRouter.post("/settings-reset/execute", superAdminOnly, versionControlController.executeSettingsReset);
versionControlRouter.get("/settings-reset/history", superAdminOnly, versionControlController.listSettingsResetHistory);

// Super Admin-only Factory Reset
versionControlRouter.get("/factory-reset/preview", superAdminOnly, versionControlController.getFactoryResetPreview);
versionControlRouter.post("/factory-reset/prepare", superAdminOnly, versionControlController.prepareFactoryReset);
versionControlRouter.post("/factory-reset/execute", superAdminOnly, versionControlController.executeFactoryReset);
versionControlRouter.get("/factory-reset/history", superAdminOnly, versionControlController.listFactoryResetHistory);

// Super Admin-only Maintenance Operation Progress
versionControlRouter.get("/operations/:id", superAdminOnly, versionControlController.getOperationStatus);

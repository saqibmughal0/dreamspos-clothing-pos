import { Request, Response, NextFunction } from "express";
import { UserRole } from "@dreamspos/shared";
import { versionControlService } from "./versionControl.service";
import { maintenanceService } from "./maintenance.service";
import { backupRestoreService } from "./backupRestore.service";
import { BadRequestError } from "../../utils/errors";

const isSuperAdminActor = (req: Request) =>
  String(req.user?.role || "").toUpperCase() === UserRole.SUPER_ADMIN;

export class VersionControlController {
  async getOverview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await versionControlService.getOverview();
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async listReleases(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await versionControlService.listReleases(
        {
          search: typeof req.query.search === "string" ? req.query.search : undefined,
          releaseType: typeof req.query.releaseType === "string" ? req.query.releaseType : undefined,
          status: typeof req.query.status === "string" ? req.query.status : undefined,
          fromDate: typeof req.query.fromDate === "string" ? req.query.fromDate : undefined,
          toDate: typeof req.query.toDate === "string" ? req.query.toDate : undefined,
          page: req.query.page ? parseInt(String(req.query.page), 10) : 1,
          limit: req.query.limit ? parseInt(String(req.query.limit), 10) : 20,
        },
        isSuperAdminActor(req)
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async listWhatsNew(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await versionControlService.listWhatsNew();
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getReleaseById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await versionControlService.getReleaseById(String(req.params.id), isSuperAdminActor(req));
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async createRelease(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await versionControlService.createRelease(req.body, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
      });
      res.status(201).json({ success: true, data, message: `Release v${data.versionNumber} draft created.` });
    } catch (err) {
      next(err);
    }
  }

  async updateRelease(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await versionControlService.updateDraftRelease(String(req.params.id), req.body, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
      });
      res.status(200).json({ success: true, data, message: `Draft release v${data.versionNumber} updated.` });
    } catch (err) {
      next(err);
    }
  }

  async publishRelease(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await versionControlService.publishRelease(String(req.params.id), req.user!.companyId, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
      });
      res.status(200).json({ success: true, data, message: `Release notes for v${data.versionNumber} published.` });
    } catch (err) {
      next(err);
    }
  }

  async archiveRelease(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await versionControlService.archiveRelease(String(req.params.id), { id: req.user!.id });
      res.status(200).json({ success: true, data, message: `Release v${data.versionNumber} archived.` });
    } catch (err) {
      next(err);
    }
  }

  async deleteRelease(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await versionControlService.deleteDraftRelease(String(req.params.id), { id: req.user!.id });
      res.status(200).json({ success: true, data, message: `Draft release v${data.versionNumber} deleted.` });
    } catch (err) {
      next(err);
    }
  }

  // Backup & Restore
  async listBackups(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.listBackups();
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async createBackup(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.createCompleteBackup("MANUAL", {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
      });
      res.status(201).json({ success: true, data, message: `Backup ${data.backupReference} created and verified.` });
    } catch (err) {
      next(err);
    }
  }

  async verifyBackup(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.verifyBackup(String(req.params.id), { id: req.user!.id });
      res.status(200).json({ success: true, data, message: `Backup ${data.backupReference} verification: ${data.verificationStatus}.` });
    } catch (err) {
      next(err);
    }
  }

  async downloadBackup(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const info = await maintenanceService.getBackupForDownload(String(req.params.id));
      res.download(info.filePath, info.fileName);
    } catch (err) {
      next(err);
    }
  }

  async deleteBackup(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.deleteBackup(
        String(req.params.id),
        String(req.body?.confirmReference || ""),
        { id: req.user!.id }
      );
      res.status(200).json({ success: true, data, message: `Backup ${data.backupReference} deleted.` });
    } catch (err) {
      next(err);
    }
  }

  async uploadBackup(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const backupFile = files.backupFile?.[0];
      const checksumFile = files.checksumFile?.[0] || null;
      if (!backupFile || !backupFile.buffer) {
        throw new BadRequestError("Backup file (.sql, .sql.gz, or .alfabkp) is required.");
      }
      const data = await backupRestoreService.uploadExternalBackup(
        {
          fileBuffer: backupFile.buffer,
          originalFilename: backupFile.originalname,
          checksumBuffer: checksumFile?.buffer || null,
          backupType: typeof req.body?.backupType === "string" ? req.body.backupType : undefined,
          backupName: typeof req.body?.backupName === "string" ? req.body.backupName : undefined,
          remarks: typeof req.body?.remarks === "string" ? req.body.remarks : undefined,
          originalEnvironment:
            typeof req.body?.originalEnvironment === "string" ? req.body.originalEnvironment : undefined,
        },
        {
          id: req.user!.id,
          name: (req.user as any)?.name || null,
          email: req.user!.email,
        }
      );
      res.status(201).json({
        success: true,
        data,
        message: `External backup ${data.backupReference} uploaded, verified, and encrypted in secure vault.`,
      });
    } catch (err) {
      next(err);
    }
  }

  async getBackupDetails(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await backupRestoreService.getBackupDetails(String(req.params.id));
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async testRestoreBackup(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await backupRestoreService.runIsolatedTestRestore(String(req.params.id), {
        id: req.user!.id,
      });
      res.status(200).json({
        success: true,
        data,
        message: data.preview.compatible
          ? `Isolated test restore passed for ${data.backup.backupReference}. Backup is Ready to Restore.`
          : `Isolated test restore flagged incompatibility: ${data.preview.compatibilityStatus}.`,
      });
    } catch (err) {
      next(err);
    }
  }

  async prepareRestore(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await backupRestoreService.prepareControlledRestore(
        String(req.params.id),
        {
          password: String(req.body?.password || ""),
          confirmDestination:
            typeof req.body?.confirmDestination === "string" ? req.body.confirmDestination : undefined,
        },
        { id: req.user!.id, name: (req.user as any)?.name || null, email: req.user!.email }
      );
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async executeRestore(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await backupRestoreService.executeControlledRestore(
        {
          operationId: String(req.body?.operationId || ""),
          confirmationToken: String(req.body?.confirmationToken || ""),
          confirmationPhrase: String(req.body?.confirmationPhrase || ""),
          confirmDestination: String(req.body?.confirmDestination || ""),
          acknowledgeReplacement: Boolean(req.body?.acknowledgeReplacement),
        },
        { id: req.user!.id, name: (req.user as any)?.name || null, email: req.user!.email }
      );
      res.status(200).json({
        success: true,
        data,
        message: `Database restore ${data.operation.operationReference} completed and verified.`,
      });
    } catch (err) {
      next(err);
    }
  }

  async listRestoreHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const items = await backupRestoreService.listRestoreHistory();
      res.status(200).json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  }

  // Settings Reset
  async getSettingsResetPreview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.getSettingsResetPreview(req.user!.companyId);
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async prepareSettingsReset(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.prepareSettingsReset(req.user!.companyId, req.body, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async executeSettingsReset(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.executeSettingsReset(req.user!.companyId, req.body, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
      });
      res.status(200).json({ success: true, data, message: "Settings Reset completed and verified." });
    } catch (err) {
      next(err);
    }
  }

  async listSettingsResetHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const items = await maintenanceService.listOperationHistory("SETTINGS_RESET");
      res.status(200).json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  }

  // Factory Reset
  async getFactoryResetPreview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.getFactoryResetPreview({
        id: req.user!.id,
        email: req.user!.email,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async prepareFactoryReset(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.prepareFactoryReset(req.body, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
      });
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async executeFactoryReset(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.executeFactoryReset(req.user!.companyId, req.body, {
        id: req.user!.id,
        name: (req.user as any)?.name || null,
        email: req.user!.email,
      });
      res.status(200).json({ success: true, data, message: "Factory Reset completed and verified." });
    } catch (err) {
      next(err);
    }
  }

  async listFactoryResetHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const items = await maintenanceService.listOperationHistory("FACTORY_RESET");
      res.status(200).json({ success: true, data: { items } });
    } catch (err) {
      next(err);
    }
  }

  async getOperationStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await maintenanceService.getOperationById(String(req.params.id));
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
}

export const versionControlController = new VersionControlController();

import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import { OAuth2Client } from "google-auth-library";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { AppError, BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from "../../utils/errors";
import {
  isPrimarySuperAdminEmail,
  markUserActivated,
  markUserDeactivated,
  resolveEffectiveRole,
} from "../../middleware/auth";
import { emailService } from "../email/email.service";
import { storageService } from "../storage/storage.service";
import { config } from "../../config";
import { canUserBackdateSales } from "../../utils/saleDate";
import {
  OTP_CONFIG,
  generateNumericOtp,
  hashOtp,
  verifyOtpHash
} from "../../utils/security";
import {
  CENTRAL_ASSIGNABLE_ROLES,
  CENTRAL_BRANCH_SCOPE,
  SINGLE_STORE_BRANCH_SCOPE,
  USER_REGISTER_SETTING_GROUP,
  formatRegisterDisplay,
  normalizeUserBranchScope,
  setUserAssignedRegisterId,
} from "../../utils/branchScope";

export interface UpdateProfileInput {
  name?: string;
  phone?: string;
  currentPassword?: string;
  newPassword?: string;
}

export class UserService {
  private googleClient = new OAuth2Client(config.google.clientId || undefined);

  async getCurrentUser(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        role: true,
        company: true,
        store: true
      }
    });

    if (!user) {
      throw new NotFoundError("User not found");
    }

    const effectiveRole = resolveEffectiveRole(user.email, user.role.name as UserRole);
    const branchScope = normalizeUserBranchScope(effectiveRole, (user as any).branchScope);
    const canBackdateSales = await canUserBackdateSales(effectiveRole, user.id);
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      pendingEmail: user.pendingEmail,
      phone: user.phone || "",
      avatar: user.avatar,
      role: effectiveRole,
      canBackdateSales,
      companyId: user.companyId,
      companyName: user.company?.name || "M. BILAL",
      storeId: branchScope === CENTRAL_BRANCH_SCOPE ? null : user.storeId,
      branchScope,
      storeName: branchScope === CENTRAL_BRANCH_SCOPE ? "Central (All Stores)" : (user.store?.name || "Main Store"),
      emailVerified: user.emailVerified,
      googleLinked: !!user.googleId,
      isActive: user.isActive,
      createdAt: user.createdAt.toISOString()
    };
  }

  /**
   * Strictly whitelisted profile update preventing modification of role, companyId, permissions, or email directly.
   */
  async updateProfile(userId: string, input: UpdateProfileInput) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { role: true, company: true, store: true }
    });

    if (!user) {
      throw new NotFoundError("User not found");
    }

    const updateData: any = {};

    // Strictly whitelist editable fields
    if (typeof input.name === "string" && input.name.trim().length > 0) {
      updateData.name = input.name.trim();
    }

    if (input.phone !== undefined) {
      updateData.phone = input.phone.trim();
    }

    // Handle password change if requested
    if (input.newPassword) {
      if (!input.currentPassword) {
        throw new BadRequestError("Current password is required to set a new password");
      }

      const isMatch = await bcrypt.compare(input.currentPassword, user.passwordHash);
      if (!isMatch) {
        throw new BadRequestError("Incorrect current password");
      }

      if (input.newPassword.length < 6) {
        throw new BadRequestError("New password must be at least 6 characters long");
      }

      updateData.passwordHash = await bcrypt.hash(input.newPassword, 10);
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: updateData,
      include: {
        role: true,
        company: true,
        store: true
      }
    });

    // If password was changed, revoke all user refresh tokens and send security notification
    if (input.newPassword) {
      await prisma.refreshToken.deleteMany({
        where: { userId }
      });
      emailService.sendPasswordChangedEmail(user.email, updatedUser.name).catch(() => {});
    }

    return {
      id: updatedUser.id,
      name: updatedUser.name,
      email: updatedUser.email,
      pendingEmail: updatedUser.pendingEmail,
      phone: updatedUser.phone || "",
      avatar: updatedUser.avatar,
      role: resolveEffectiveRole(updatedUser.email, updatedUser.role.name as UserRole),
      companyId: updatedUser.companyId,
      companyName: updatedUser.company?.name || "M. BILAL",
      storeId: updatedUser.storeId,
      storeName: updatedUser.store?.name || "Main Store",
      emailVerified: updatedUser.emailVerified,
      googleLinked: !!updatedUser.googleId,
      isActive: updatedUser.isActive,
      createdAt: updatedUser.createdAt.toISOString()
    };
  }

  /**
   * Request email change: verifies current password, validates new email uniqueness, sends OTP to new address
   */
  async requestEmailChange(userId: string, newEmail: string, currentPassword?: string) {
    const normalizedEmail = newEmail.trim().toLowerCase();

    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      throw new BadRequestError("A valid new email address is required");
    }

    const user = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (!user) {
      throw new NotFoundError("User not found");
    }

    if (user.email.toLowerCase() === normalizedEmail) {
      throw new BadRequestError("New email address cannot be identical to your current email");
    }

    // Require current password for security verification
    if (!currentPassword) {
      throw new BadRequestError("Current password is required to initiate an email change");
    }

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) {
      throw new BadRequestError("Incorrect current password");
    }

    // Check if new email is already registered by another account
    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail }
    });

    if (existing && existing.id !== userId) {
      throw new BadRequestError("This email address is already in use by another account");
    }

    // Rate limit OTP requests
    const now = new Date();
    if (
      user.verificationSentAt &&
      now.getTime() - user.verificationSentAt.getTime() < OTP_CONFIG.RATE_LIMIT_COOLDOWN_MS
    ) {
      throw new BadRequestError("Please wait 60 seconds before requesting another verification code.");
    }

    const rawOtp = generateNumericOtp();
    const tokenHash = hashOtp("email-change", rawOtp);
    const expires = new Date(Date.now() + OTP_CONFIG.EXPIRATION_MS);

    await prisma.user.update({
      where: { id: userId },
      data: {
        pendingEmail: normalizedEmail,
        verificationTokenHash: tokenHash,
        verificationTokenExpires: expires,
        verificationAttempts: 0,
        verificationSentAt: now
      }
    });

    await emailService.sendEmailChangeOtp(normalizedEmail, user.name, rawOtp);

    return {
      success: true,
      pendingEmail: normalizedEmail,
      message: `A verification code has been sent to ${normalizedEmail}. Please enter the code to confirm the email change.`
    };
  }

  /**
   * Verify email change OTP and update user's email address
   */
  async verifyEmailChange(userId: string, otp: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (!user) {
      throw new NotFoundError("User not found");
    }

    if (!user.pendingEmail) {
      throw new BadRequestError("No pending email change request found");
    }

    if (user.verificationAttempts >= OTP_CONFIG.MAX_ATTEMPTS) {
      await prisma.user.update({
        where: { id: userId },
        data: {
          pendingEmail: null,
          verificationTokenHash: null,
          verificationTokenExpires: null
        }
      });
      throw new BadRequestError("Too many failed attempts. The email change request has been cancelled.");
    }

    await prisma.user.update({
      where: { id: userId },
      data: { verificationAttempts: { increment: 1 } }
    });

    if (!user.verificationTokenExpires || user.verificationTokenExpires < new Date()) {
      throw new BadRequestError("Verification code has expired. Please initiate email change again.");
    }

    const isValid = verifyOtpHash("email-change", otp.trim(), user.verificationTokenHash);
    if (!isValid) {
      throw new BadRequestError("Invalid verification code");
    }

    // Commit email change
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        email: user.pendingEmail,
        emailVerified: true,
        pendingEmail: null,
        verificationTokenHash: null,
        verificationTokenExpires: null,
        verificationAttempts: 0
      }
    });

    return {
      success: true,
      email: updatedUser.email,
      message: "Email address updated successfully!"
    };
  }

  /**
   * Link Google account securely for an already authenticated user
   */
  async linkGoogleAccount(userId: string, credential: string) {
    let payload: any = null;

    try {
      if (config.google.clientId) {
        const ticket = await this.googleClient.verifyIdToken({
          idToken: credential,
          audience: config.google.clientId
        });
        payload = ticket.getPayload();
      } else {
        payload = jwt.decode(credential) as any;
      }
    } catch (err: any) {
      throw new BadRequestError("Invalid Google credential: " + err.message);
    }

    if (!payload || !payload.sub) {
      throw new BadRequestError("Invalid Google token payload");
    }

    const googleId = payload.sub as string;

    // Check if another account is already linked to this Google ID
    const existing = await prisma.user.findUnique({
      where: { googleId }
    });

    if (existing && existing.id !== userId) {
      throw new BadRequestError("This Google account is already linked to another user account");
    }

    await prisma.user.update({
      where: { id: userId },
      data: { googleId }
    });

    return {
      success: true,
      googleLinked: true,
      message: "Google account successfully linked!"
    };
  }

  /**
   * Unlink Google account
   */
  async unlinkGoogleAccount(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (!user) {
      throw new NotFoundError("User not found");
    }

    if (!user.googleId) {
      throw new BadRequestError("No Google account is currently linked");
    }

    await prisma.user.update({
      where: { id: userId },
      data: { googleId: null }
    });

    return {
      success: true,
      googleLinked: false,
      message: "Google account unlinked successfully."
    };
  }

  /**
   * Upload and set profile avatar with validation and previous file cleanup
   */
  async updateAvatar(userId: string, buffer: Buffer, originalName: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (!user) {
      throw new NotFoundError("User not found");
    }

    // Delete existing avatar file if stored
    if (user.avatar) {
      await storageService.deleteAvatar(user.avatar);
    }

    // Store new avatar through modular storage service
    const stored = await storageService.saveAvatar(userId, buffer, originalName);

    await prisma.user.update({
      where: { id: userId },
      data: { avatar: stored.url }
    });

    return {
      avatar: stored.url,
      provider: stored.provider
    };
  }

  /**
   * Remove profile avatar and delete underlying stored file
   */
  async removeAvatar(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId }
    });

    if (user?.avatar) {
      await storageService.deleteAvatar(user.avatar);
    }

    await prisma.user.update({
      where: { id: userId },
      data: { avatar: null }
    });

    return {
      avatar: null
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SUPER_ADMIN USER MANAGEMENT, ROLES MATRIX & DELETE ACCOUNT REQUESTS
  // ═══════════════════════════════════════════════════════════════════════════

  private normalizePhone(raw: string): string {
    const cleaned = String(raw || "").replace(/[\s\-()]/g, "").trim();
    if (!cleaned) {
      throw new BadRequestError("Phone number is required.");
    }
    // Pakistani mobile normalization: 03XXXXXXXXX -> +923XXXXXXXXX, 923XXXXXXXXX -> +923XXXXXXXXX
    if (/^03\d{9}$/.test(cleaned)) {
      return `+92${cleaned.slice(1)}`;
    }
    if (/^923\d{9}$/.test(cleaned)) {
      return `+${cleaned}`;
    }
    if (/^00923\d{9}$/.test(cleaned)) {
      return `+${cleaned.slice(2)}`;
    }
    if (/^\+923\d{9}$/.test(cleaned)) {
      return cleaned;
    }
    // Allow other valid international / local numbers (10-15 digits, optional leading +)
    if (/^\+?\d{10,15}$/.test(cleaned)) {
      return cleaned;
    }
    throw new BadRequestError(
      "Enter a valid phone number (e.g. 03001234567 or +923001234567)."
    );
  }

  private async getUserDescriptionsMap(userIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (!userIds.length) return map;
    try {
      const logs = await prisma.auditLog.findMany({
        where: {
          entityType: "USER_PROFILE_META",
          entityId: { in: userIds },
        },
        orderBy: { createdAt: "desc" },
      });
      for (const log of logs) {
        if (log.entityId && !map.has(log.entityId) && log.newValues) {
          try {
            const parsed = JSON.parse(log.newValues);
            if (typeof parsed.description === "string") {
              map.set(log.entityId, parsed.description);
            }
          } catch {
            // ignore malformed json
          }
        }
      }
    } catch {
      // gracefully degrade if auditLog lookup fails in mocked tests
    }
    return map;
  }

  private async getSoftDeletedUserIds(userIds: string[]): Promise<Set<string>> {
    const deletedSet = new Set<string>();
    if (!userIds.length) return deletedSet;
    try {
      const logs = await prisma.auditLog.findMany({
        where: {
          entityType: "USER",
          entityId: { in: userIds },
          action: { in: ["USER_DELETED", "USER_DEACTIVATED", "USER_UPDATED", "USER_RESTORED"] },
        },
        orderBy: { createdAt: "desc" },
      });
      const latestActionByUser = new Map<string, string>();
      for (const log of logs) {
        if (log.entityId && !latestActionByUser.has(log.entityId)) {
          latestActionByUser.set(log.entityId, log.action);
        }
      }
      for (const [uid, action] of latestActionByUser.entries()) {
        if (action === "USER_DELETED" || action === "USER_DEACTIVATED") {
          deletedSet.add(uid);
        }
      }
    } catch {
      // gracefully degrade if auditLog lookup fails in mocked tests
    }
    return deletedSet;
  }

  private buildArchivedEmail(userId: string): string {
    const shortId =
      String(userId || "user")
        .replace(/[^a-zA-Z0-9]/g, "")
        .slice(0, 12) || "user";
    const nonce = crypto.randomBytes(4).toString("hex");
    // Guaranteed <= 191 chars, globally unique, and non-routable (RFC 2606 .invalid TLD)
    return `deleted+${shortId}+${Date.now()}+${nonce}@deleted.invalid`;
  }

  private async isConfirmedDeletedUser(userId: string, tx: any = prisma): Promise<boolean> {
    if (!userId || !tx?.auditLog?.findFirst) return false;
    try {
      const latestLifecycleLog = await tx.auditLog.findFirst({
        where: {
          entityType: "USER",
          entityId: userId,
          action: { in: ["USER_DELETED", "USER_UPDATED", "USER_RESTORED"] },
        },
        orderBy: { createdAt: "desc" },
        select: { action: true },
      });
      return latestLifecycleLog?.action === "USER_DELETED";
    } catch {
      return false;
    }
  }

  private async countActiveSuperAdmins(companyId: string): Promise<number> {
    const activeUsers = await prisma.user.findMany({
      where: { companyId, isActive: true },
      select: { email: true, role: { select: { name: true } } },
    });
    return activeUsers.filter(
      (u) => resolveEffectiveRole(u.email, u.role.name as UserRole) === UserRole.SUPER_ADMIN
    ).length;
  }

  private formatManagedUser(
    u: any,
    description = "",
    assignedRegister?: { id: string; name: string; terminalId: string; storeId: string } | null
  ) {
    const effectiveRole = resolveEffectiveRole(u.email, u.role?.name as UserRole);
    const branchScope = normalizeUserBranchScope(effectiveRole, u.branchScope);
    const isCentral = branchScope === CENTRAL_BRANCH_SCOPE;
    const regDisplay = !isCentral && assignedRegister ? formatRegisterDisplay(assignedRegister) : null;
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone || "",
      avatar: u.avatar || null,
      role: effectiveRole,
      dbRole: u.role?.name || effectiveRole,
      isPrimarySuperAdmin: isPrimarySuperAdminEmail(u.email),
      isActive: u.isActive,
      status: u.isActive ? "Active" : "Inactive",
      emailVerified: u.emailVerified,
      storeId: isCentral ? null : (u.storeId || null),
      branchScope,
      storeName: isCentral ? "Central (All Stores)" : (u.store?.name || "—"),
      registerId: isCentral ? null : (assignedRegister?.id || null),
      registerName: regDisplay?.registerName || null,
      registerNumber: regDisplay?.registerNumber || null,
      registerReference: regDisplay?.registerReference || null,
      description,
      createdAt: u.createdAt instanceof Date ? u.createdAt.toISOString() : u.createdAt,
    };
  }

  async listCompanyUsers(
    companyId: string,
    filters: { search?: string; status?: string; role?: string; includeDeleted?: boolean } = {}
  ) {
    const users = await prisma.user.findMany({
      where: { companyId },
      include: {
        role: { select: { id: true, name: true } },
        store: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const userIds = users.map((u) => u.id);
    const [descMap, softDeletedIds, regSettings, companyRegisters] = await Promise.all([
      this.getUserDescriptionsMap(userIds),
      filters.includeDeleted ? Promise.resolve(new Set<string>()) : this.getSoftDeletedUserIds(userIds),
      prisma.setting?.findMany
        ? prisma.setting
            .findMany({
              where: { companyId, group: USER_REGISTER_SETTING_GROUP, key: { in: userIds } },
              select: { key: true, value: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      prisma.cashRegister?.findMany
        ? prisma.cashRegister
            .findMany({
              where: { isActive: true, store: { companyId } },
              select: { id: true, storeId: true, name: true, terminalId: true },
              orderBy: { createdAt: "asc" },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const regById = new Map<string, any>();
    const regsByStore = new Map<string, any[]>();
    for (const r of companyRegisters || []) {
      regById.set(r.id, r);
      const arr = regsByStore.get(r.storeId) || [];
      arr.push(r);
      regsByStore.set(r.storeId, arr);
    }
    const savedRegByUser = new Map<string, string>();
    for (const s of regSettings || []) {
      if (s.key && s.value) savedRegByUser.set(s.key, String(s.value).trim());
    }

    const visibleUsers = filters.includeDeleted
      ? users
      : users.filter((u) => !(u.isActive === false && softDeletedIds.has(u.id)));

    let formatted = visibleUsers.map((u) => {
      const savedRegId = savedRegByUser.get(u.id);
      let resolvedReg = savedRegId ? regById.get(savedRegId) || null : null;
      if (resolvedReg && u.storeId && resolvedReg.storeId !== u.storeId) {
        resolvedReg = null;
      }
      if (!resolvedReg && u.storeId) {
        const storeRegs = regsByStore.get(u.storeId) || [];
        if (storeRegs.length === 1) resolvedReg = storeRegs[0];
      }
      return this.formatManagedUser(u, descMap.get(u.id) || "", resolvedReg);
    });

    if (filters.status) {
      const s = filters.status.trim().toLowerCase();
      if (s === "active") formatted = formatted.filter((u) => u.isActive);
      else if (s === "inactive") formatted = formatted.filter((u) => !u.isActive);
    }

    if (filters.role) {
      const r = filters.role.trim().toUpperCase();
      formatted = formatted.filter((u) => u.role === r);
    }

    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      formatted = formatted.filter(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.phone.toLowerCase().includes(q) ||
          u.role.toLowerCase().includes(q)
      );
    }

    return {
      items: formatted,
      total: formatted.length,
    };
  }

  async getCompanyUserById(companyId: string, targetUserId: string) {
    const user = await prisma.user.findFirst({
      where: { id: targetUserId, companyId },
      include: {
        role: { select: { id: true, name: true } },
        store: { select: { id: true, name: true } },
      },
    });
    if (!user) {
      throw new NotFoundError("User not found for this company.");
    }
    const descMap = await this.getUserDescriptionsMap([user.id]);
    return this.formatManagedUser(user, descMap.get(user.id) || "");
  }

  async createCompanyUser(
    companyId: string,
    actorId: string,
    input: {
      name?: string;
      phone?: string;
      email?: string;
      role?: string;
      password?: string;
      description?: string;
      storeId?: string;
      branchScope?: string;
      registerId?: string;
    },
    avatarFile?: { buffer: Buffer; originalname: string }
  ) {
    const name = String(input.name || "").trim();
    if (name.length < 2 || name.length > 100) {
      throw new BadRequestError("User Name is required (2 to 100 characters).");
    }

    const phone = this.normalizePhone(input.phone || "");

    const email = String(input.email || "").trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestError("A valid Email address is required.");
    }

    const requestedRole = String(input.role || "").trim().toUpperCase();
    const assignableRoles: string[] = [
      UserRole.ADMIN,
      UserRole.CASHIER,
      UserRole.ACCOUNTANT,
      UserRole.INVENTORY,
      UserRole.SUPERVISOR,
    ];
    if (!assignableRoles.includes(requestedRole)) {
      throw new BadRequestError(
        "Role must be ADMIN, CASHIER, ACCOUNTANT, INVENTORY, or SUPERVISOR. SUPER_ADMIN cannot be assigned through Add New User."
      );
    }

    const password = String(input.password || "");
    if (password.length < 8) {
      throw new BadRequestError("Password is required and must be at least 8 characters long.");
    }

    const description = String(input.description || "").trim();
    if (!description) {
      throw new BadRequestError("Description is required.");
    }
    if (description.length > 600) {
      throw new BadRequestError("Description must not exceed 600 characters.");
    }

    if (!avatarFile || !avatarFile.buffer || avatarFile.buffer.length === 0) {
      throw new BadRequestError("Profile Photo (Avatar) is required for new user creation.");
    }

    const existingEmail = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, isActive: true },
    });
    let legacyDeletedUserToArchive: { id: string; email: string } | null = null;
    if (existingEmail) {
      const canReleaseLegacyEmail =
        !isPrimarySuperAdminEmail(existingEmail.email) &&
        existingEmail.isActive === false &&
        (await this.isConfirmedDeletedUser(existingEmail.id));

      if (!canReleaseLegacyEmail) {
        throw new AppError(409, "An account with this email address already exists.");
      }
      legacyDeletedUserToArchive = { id: existingEmail.id, email: existingEmail.email };
    }

    let roleRecord = await prisma.role.findUnique({ where: { name: requestedRole } });
    if (!roleRecord) {
      const roleDesc =
        requestedRole === UserRole.ADMIN
          ? "Administrator"
          : requestedRole === UserRole.ACCOUNTANT
            ? "Accountant"
            : requestedRole === UserRole.INVENTORY
              ? "Inventory Manager"
              : requestedRole === UserRole.SUPERVISOR
                ? "Reports Supervisor"
                : "POS Cashier";
      roleRecord = await prisma.role.create({
        data: {
          name: requestedRole,
          description: roleDesc,
          isSystem: true,
        },
      });
    }

    // Resolve explicit Central vs Single-Store assignment (Central is strictly INVENTORY and ACCOUNTANT roles only)
    const rawStoreId = typeof input.storeId === "string" ? input.storeId.trim() : "";
    const rawBranchScope = typeof input.branchScope === "string" ? input.branchScope.trim().toUpperCase() : "";
    const requestedCentral =
      rawBranchScope === CENTRAL_BRANCH_SCOPE || rawStoreId.toUpperCase() === CENTRAL_BRANCH_SCOPE;

    if (requestedCentral && !CENTRAL_ASSIGNABLE_ROLES.has(requestedRole)) {
      throw new BadRequestError(
        "Central (All Stores) assignment is only available for Inventory and Accountant roles."
      );
    }

    const branchScope: "CENTRAL" | "SINGLE_STORE" = requestedCentral
      ? CENTRAL_BRANCH_SCOPE
      : SINGLE_STORE_BRANCH_SCOPE;

    // Resolve store assignment (validate company ownership)
    let storeId: string | null = null;
    if (requestedCentral) {
      storeId = null;
    } else if (rawStoreId) {
      const store = await prisma.store.findFirst({
        where: { id: rawStoreId, companyId },
      });
      if (!store) throw new BadRequestError("Selected store was not found for this company.");
      storeId = store.id;
    } else if (input.storeId === undefined && !CENTRAL_ASSIGNABLE_ROLES.has(requestedRole)) {
      const firstStore = await prisma.store.findFirst({
        where: { companyId },
        orderBy: { createdAt: "asc" },
      });
      storeId = firstStore?.id || null;
    }

    // Validate optional registerId strictly against assigned storeId (never assigned for Central users)
    let resolvedRegister: any = null;
    if (!requestedCentral && input.registerId && String(input.registerId).trim()) {
      const reg = await prisma.cashRegister.findFirst({
        where: { id: String(input.registerId).trim(), isActive: true, store: { companyId } },
      });
      if (!reg) {
        throw new BadRequestError("Selected cash register was not found or is inactive.");
      }
      if (!storeId || reg.storeId !== storeId) {
        throw new BadRequestError(
          "Selected cash register does not belong to the assigned store/branch."
        );
      }
      resolvedRegister = reg;
    } else if (storeId && prisma.cashRegister?.findMany) {
      const storeRegs = await prisma.cashRegister
        .findMany({
          where: { storeId, isActive: true, store: { companyId } },
          orderBy: { createdAt: "asc" },
        })
        .catch(() => []);
      if (storeRegs.length === 1) {
        resolvedRegister = storeRegs[0];
      }
    }

    const tempUserId = crypto.randomUUID();
    const storedAvatar = await storageService.saveAvatar(
      tempUserId,
      avatarFile.buffer,
      avatarFile.originalname
    );

    const passwordHash = await bcrypt.hash(password, 10);

    const createWithTx = async (tx: any) => {
      if (legacyDeletedUserToArchive) {
        const archivedEmail = this.buildArchivedEmail(legacyDeletedUserToArchive.id);
        await tx.user.update({
          where: { id: legacyDeletedUserToArchive.id },
          data: {
            isActive: false,
            email: archivedEmail,
            googleId: null,
            pendingEmail: null,
            verificationTokenHash: null,
            verificationTokenExpires: null,
            resetPasswordTokenHash: null,
            resetPasswordExpires: null,
          },
        });
        await tx.refreshToken.deleteMany({
          where: { userId: legacyDeletedUserToArchive.id },
        });
        await tx.auditLog.create({
          data: {
            userId: actorId,
            action: "USER_EMAIL_RELEASED",
            entityType: "USER",
            entityId: legacyDeletedUserToArchive.id,
            oldValues: JSON.stringify({ originalEmail: legacyDeletedUserToArchive.email }),
            newValues: JSON.stringify({
              archivedEmail,
              reason: "LEGACY_SOFT_DELETED_EMAIL_REUSE",
              preservedHistory: true,
            }),
          },
        });
      }

      const createdUser = await tx.user.create({
        data: {
          id: tempUserId,
          companyId,
          storeId,
          branchScope,
          roleId: roleRecord.id,
          name,
          email,
          phone,
          avatar: storedAvatar.url,
          passwordHash,
          emailVerified: true,
          isActive: true,
        },
        include: {
          role: { select: { id: true, name: true } },
          store: { select: { id: true, name: true } },
        },
      });

      // Persist description & audit log safely (never logging passwords)
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "USER_DESCRIPTION_SET",
          entityType: "USER_PROFILE_META",
          entityId: createdUser.id,
          newValues: JSON.stringify({ description }),
        },
      });

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "USER_CREATED",
          entityType: "USER",
          entityId: createdUser.id,
          newValues: JSON.stringify({
            name: createdUser.name,
            email: createdUser.email,
            phone: createdUser.phone,
            role: requestedRole,
            storeId,
            branchScope,
            isActive: true,
          }),
        },
      });

      if (resolvedRegister) {
        await setUserAssignedRegisterId(tx, companyId, createdUser.id, resolvedRegister.id);
      }

      return createdUser;
    };

    const created = await prisma.$transaction(async (tx) => createWithTx(tx));

    if (legacyDeletedUserToArchive) {
      markUserDeactivated(legacyDeletedUserToArchive.id);
    }

    return this.formatManagedUser(created, description, resolvedRegister);
  }

  async updateCompanyUser(
    companyId: string,
    actorId: string,
    targetUserId: string,
    input: {
      name?: string;
      phone?: string;
      role?: string;
      isActive?: boolean | string;
      description?: string;
      storeId?: string | null;
      branchScope?: string | null;
      registerId?: string | null;
    },
    avatarFile?: { buffer: Buffer; originalname: string }
  ) {
    const target = await prisma.user.findFirst({
      where: { id: targetUserId, companyId },
      include: {
        role: { select: { id: true, name: true } },
        store: { select: { id: true, name: true } },
      },
    });
    if (!target) {
      throw new NotFoundError("User not found for this company.");
    }

    const currentEffectiveRole = resolveEffectiveRole(target.email, target.role.name as UserRole);
    const isProtectedPrimary = isPrimarySuperAdminEmail(target.email);

    const updateData: any = {};

    if (input.name !== undefined) {
      const name = String(input.name).trim();
      if (name.length < 2 || name.length > 100) {
        throw new BadRequestError("User Name must be between 2 and 100 characters.");
      }
      updateData.name = name;
    }

    if (input.phone !== undefined) {
      updateData.phone = this.normalizePhone(input.phone);
    }

    if (input.role !== undefined && String(input.role).trim() !== "") {
      const nextRole = String(input.role).trim().toUpperCase();
      if (nextRole !== currentEffectiveRole) {
        if (isProtectedPrimary) {
          throw new ForbiddenError("Primary Super Admin role cannot be modified.");
        }
        if (
          nextRole !== UserRole.ADMIN &&
          nextRole !== UserRole.CASHIER &&
          nextRole !== UserRole.ACCOUNTANT &&
          nextRole !== UserRole.INVENTORY &&
          nextRole !== UserRole.SUPERVISOR
        ) {
          throw new BadRequestError("Only ADMIN, CASHIER, ACCOUNTANT, INVENTORY, or SUPERVISOR roles can be assigned.");
        }
        if (currentEffectiveRole === UserRole.SUPER_ADMIN) {
          const count = await this.countActiveSuperAdmins(companyId);
          if (count <= 1) {
            throw new BadRequestError("Cannot demote the last active Super Admin.");
          }
        }
        let roleRecord = await prisma.role.findUnique({ where: { name: nextRole } });
        if (!roleRecord) {
          roleRecord = await prisma.role.create({
            data: { name: nextRole, description: nextRole, isSystem: true },
          });
        }
        updateData.roleId = roleRecord.id;
      }
    }

    let nextActive: boolean | undefined;
    if (input.isActive !== undefined) {
      nextActive =
        typeof input.isActive === "boolean"
          ? input.isActive
          : String(input.isActive).toLowerCase() === "true";

      if (!nextActive) {
        if (isProtectedPrimary) {
          throw new ForbiddenError("Primary Super Admin account cannot be deactivated.");
        }
        if (target.id === actorId) {
          throw new BadRequestError("You cannot deactivate your own active account.");
        }
        if (currentEffectiveRole === UserRole.SUPER_ADMIN) {
          const count = await this.countActiveSuperAdmins(companyId);
          if (count <= 1) {
            throw new BadRequestError("Cannot deactivate the last active Super Admin.");
          }
        }
      }
      if (nextActive && target.isActive === false) {
        const isDeleted = await this.isConfirmedDeletedUser(target.id);
        if (isDeleted) {
          throw new BadRequestError(
            "Deleted user accounts cannot be reactivated. Please create a new user account."
          );
        }
      }
      updateData.isActive = nextActive;
    }

    if (avatarFile && avatarFile.buffer && avatarFile.buffer.length > 0) {
      const stored = await storageService.saveAvatar(
        target.id,
        avatarFile.buffer,
        avatarFile.originalname
      );
      if (target.avatar && target.avatar !== stored.url) {
        await storageService.deleteAvatar(target.avatar).catch(() => {});
      }
      updateData.avatar = stored.url;
    }

    let nextDescription: string | undefined;
    if (input.description !== undefined) {
      const desc = String(input.description).trim();
      if (desc.length > 600) {
        throw new BadRequestError("Description must not exceed 600 characters.");
      }
      nextDescription = desc;
    }

    // Determine final effective role after any role change
    const nextEffectiveRole =
      input.role !== undefined && String(input.role).trim() !== ""
        ? (String(input.role).trim().toUpperCase() as UserRole)
        : currentEffectiveRole;

    const prevBranchScope = normalizeUserBranchScope(currentEffectiveRole, (target as any).branchScope);

    // Validate explicit Central vs Single-Store branch assignment
    const rawUpdateStoreId =
      input.storeId !== undefined && input.storeId !== null ? String(input.storeId).trim() : undefined;
    const rawUpdateScope =
      input.branchScope !== undefined && input.branchScope !== null
        ? String(input.branchScope).trim().toUpperCase()
        : undefined;

    const requestedCentralUpdate =
      rawUpdateScope === CENTRAL_BRANCH_SCOPE ||
      (rawUpdateStoreId !== undefined && rawUpdateStoreId.toUpperCase() === CENTRAL_BRANCH_SCOPE);

    if (requestedCentralUpdate && !CENTRAL_ASSIGNABLE_ROLES.has(nextEffectiveRole)) {
      throw new BadRequestError(
        "Central (All Stores) assignment is only available for Inventory and Accountant roles."
      );
    }

    let nextBranchScope: "CENTRAL" | "SINGLE_STORE" = prevBranchScope;
    let effectiveStoreId: string | null = target.storeId || null;

    if (requestedCentralUpdate) {
      nextBranchScope = CENTRAL_BRANCH_SCOPE;
      updateData.branchScope = CENTRAL_BRANCH_SCOPE;
      updateData.storeId = null;
      effectiveStoreId = null;
    } else if (!CENTRAL_ASSIGNABLE_ROLES.has(nextEffectiveRole)) {
      // Role is not INVENTORY/ACCOUNTANT (or changed away from them) -> automatically revoke CENTRAL scope
      if (prevBranchScope === CENTRAL_BRANCH_SCOPE || rawUpdateScope === SINGLE_STORE_BRANCH_SCOPE) {
        nextBranchScope = SINGLE_STORE_BRANCH_SCOPE;
        updateData.branchScope = SINGLE_STORE_BRANCH_SCOPE;
      }
      if (input.storeId !== undefined) {
        const cleanStoreId = rawUpdateStoreId || "";
        if (cleanStoreId) {
          const store = await prisma.store.findFirst({
            where: { id: cleanStoreId, companyId },
          });
          if (!store) {
            throw new BadRequestError("Selected store/branch was not found for this company.");
          }
          updateData.storeId = store.id;
          effectiveStoreId = store.id;
        } else {
          updateData.storeId = null;
          effectiveStoreId = null;
        }
      }
    } else {
      // INVENTORY role explicitly switching to Unassigned or a single store
      if (rawUpdateScope === SINGLE_STORE_BRANCH_SCOPE || input.storeId !== undefined) {
        nextBranchScope = SINGLE_STORE_BRANCH_SCOPE;
        updateData.branchScope = SINGLE_STORE_BRANCH_SCOPE;
        const cleanStoreId = rawUpdateStoreId || "";
        if (cleanStoreId) {
          const store = await prisma.store.findFirst({
            where: { id: cleanStoreId, companyId },
          });
          if (!store) {
            throw new BadRequestError("Selected store/branch was not found for this company.");
          }
          updateData.storeId = store.id;
          effectiveStoreId = store.id;
        } else {
          updateData.storeId = null;
          effectiveStoreId = null;
        }
      }
    }

    // Validate optional register reassignment strictly against effectiveStoreId (cleared for Central users)
    let resolvedRegister: any = null;
    let shouldUpdateRegisterPref = false;
    if (nextBranchScope === CENTRAL_BRANCH_SCOPE) {
      shouldUpdateRegisterPref = true;
      resolvedRegister = null;
    } else if (input.registerId !== undefined) {
      shouldUpdateRegisterPref = true;
      const cleanRegId = input.registerId ? String(input.registerId).trim() : "";
      if (cleanRegId) {
        const reg = await prisma.cashRegister.findFirst({
          where: { id: cleanRegId, isActive: true, store: { companyId } },
        });
        if (!reg) {
          throw new BadRequestError("Selected cash register was not found or is inactive.");
        }
        if (!effectiveStoreId || reg.storeId !== effectiveStoreId) {
          throw new BadRequestError(
            "Selected cash register does not belong to the assigned store/branch."
          );
        }
        resolvedRegister = reg;
      } else if (effectiveStoreId && prisma.cashRegister?.findMany) {
        const storeRegs = await prisma.cashRegister.findMany({
          where: { storeId: effectiveStoreId, isActive: true, store: { companyId } },
          orderBy: { createdAt: "asc" },
        });
        if (storeRegs.length === 1) resolvedRegister = storeRegs[0];
      }
    } else if (input.storeId !== undefined) {
      // Store changed without explicit registerId -> clear stale register preference and auto-select if store has 1 register
      shouldUpdateRegisterPref = true;
      if (effectiveStoreId && prisma.cashRegister?.findMany) {
        const storeRegs = await prisma.cashRegister.findMany({
          where: { storeId: effectiveStoreId, isActive: true, store: { companyId } },
          orderBy: { createdAt: "asc" },
        });
        if (storeRegs.length === 1) resolvedRegister = storeRegs[0];
      }
    }

    const updated = await prisma.user.update({
      where: { id: target.id },
      data: updateData,
      include: {
        role: { select: { id: true, name: true } },
        store: { select: { id: true, name: true } },
      },
    });

    if (shouldUpdateRegisterPref) {
      await setUserAssignedRegisterId(prisma, companyId, target.id, resolvedRegister?.id || null);
    }

    const assignmentChanged =
      nextEffectiveRole !== currentEffectiveRole ||
      nextBranchScope !== prevBranchScope ||
      effectiveStoreId !== (target.storeId || null);

    if (nextActive === false) {
      await prisma.refreshToken.deleteMany({ where: { userId: target.id } });
      markUserDeactivated(target.id);
    } else if (nextActive === true) {
      markUserActivated(target.id);
    }

    // Revoke refresh tokens whenever role, store, or Central branchScope changes so stale sessions refresh
    if (assignmentChanged && nextActive !== false && prisma.refreshToken?.deleteMany) {
      await prisma.refreshToken.deleteMany({ where: { userId: target.id } });
    }

    if (nextDescription !== undefined) {
      await prisma.auditLog.create({
        data: {
          userId: actorId,
          action: "USER_DESCRIPTION_SET",
          entityType: "USER_PROFILE_META",
          entityId: target.id,
          newValues: JSON.stringify({ description: nextDescription }),
        },
      });
    }

    await prisma.auditLog.create({
      data: {
        userId: actorId,
        action: "USER_UPDATED",
        entityType: "USER",
        entityId: target.id,
        oldValues: JSON.stringify({
          name: target.name,
          phone: target.phone,
          role: currentEffectiveRole,
          storeId: target.storeId || null,
          branchScope: prevBranchScope,
          isActive: target.isActive,
        }),
        newValues: JSON.stringify({
          name: updated.name,
          phone: updated.phone,
          role: resolveEffectiveRole(updated.email, updated.role.name as UserRole),
          storeId: updated.storeId || null,
          branchScope: nextBranchScope,
          isActive: updated.isActive,
        }),
      },
    });

    const descMap = await this.getUserDescriptionsMap([updated.id]);
    return this.formatManagedUser(
      updated,
      nextDescription !== undefined ? nextDescription : descMap.get(updated.id) || ""
    );
  }

  async deactivateCompanyUser(companyId: string, actorId: string, targetUserId: string) {
    const target = await prisma.user.findFirst({
      where: { id: targetUserId, companyId },
      include: { role: { select: { name: true } } },
    });
    if (!target) {
      throw new NotFoundError("User not found for this company.");
    }

    if (isPrimarySuperAdminEmail(target.email)) {
      throw new ForbiddenError("Primary Super Admin account cannot be deactivated or deleted.");
    }
    if (target.id === actorId) {
      throw new BadRequestError("You cannot deactivate your own account.");
    }

    const effectiveRole = resolveEffectiveRole(target.email, target.role.name as UserRole);
    if (effectiveRole === UserRole.SUPER_ADMIN) {
      const count = await this.countActiveSuperAdmins(companyId);
      if (count <= 1) {
        throw new BadRequestError("Cannot deactivate the last active Super Admin.");
      }
    }

    const archivedEmail = this.buildArchivedEmail(target.id);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: target.id },
        data: {
          isActive: false,
          email: archivedEmail,
          googleId: null,
          pendingEmail: null,
          verificationTokenHash: null,
          verificationTokenExpires: null,
          resetPasswordTokenHash: null,
          resetPasswordExpires: null,
        },
      });

      await tx.refreshToken.deleteMany({ where: { userId: target.id } });

      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: "USER_DELETED",
          entityType: "USER",
          entityId: target.id,
          oldValues: JSON.stringify({
            originalEmail: target.email,
            isActive: target.isActive,
            role: effectiveRole,
          }),
          newValues: JSON.stringify({
            archivedEmail,
            isActive: false,
            softDeleted: true,
            emailReleased: true,
            preservedHistory: true,
          }),
        },
      });
    });

    markUserDeactivated(target.id);

    return {
      id: target.id,
      email: target.email,
      isActive: false,
      softDeleted: true,
      emailReleased: true,
      message: "User removed from active list, email released, and sessions revoked. Historical records preserved.",
    };
  }

  async getRolesPermissionMatrix(companyId: string) {
    const users = await prisma.user.findMany({
      where: { companyId },
      select: { id: true, email: true, isActive: true, role: { select: { name: true } } },
    });
    const softDeletedIds = await this.getSoftDeletedUserIds(users.map((u) => u.id));
    const visibleUsers = users.filter((u) => !(u.isActive === false && softDeletedIds.has(u.id)));

    const counts: Record<string, { total: number; active: number }> = {
      SUPER_ADMIN: { total: 0, active: 0 },
      ADMIN: { total: 0, active: 0 },
      CASHIER: { total: 0, active: 0 },
      ACCOUNTANT: { total: 0, active: 0 },
      INVENTORY: { total: 0, active: 0 },
      SUPERVISOR: { total: 0, active: 0 },
    };

    for (const u of visibleUsers) {
      const eff = resolveEffectiveRole(u.email, u.role.name as UserRole);
      if (counts[eff]) {
        counts[eff].total += 1;
        if (u.isActive) counts[eff].active += 1;
      }
    }

    const roles = [
      {
        code: UserRole.SUPER_ADMIN,
        name: "Super Admin",
        description: "Primary POS owner with complete operational and User Management control.",
        assignableInAddUser: false,
        usersTotal: counts.SUPER_ADMIN.total,
        usersActive: counts.SUPER_ADMIN.active,
      },
      {
        code: UserRole.ADMIN,
        name: "Admin",
        description: "Business operations manager (Inventory, Stock, Sales, Purchases, Finance, Reports, HRM). No User Management access.",
        assignableInAddUser: true,
        usersTotal: counts.ADMIN.total,
        usersActive: counts.ADMIN.active,
      },
      {
        code: UserRole.CASHIER,
        name: "Cashier",
        description: "Operational View & Create access across POS, Sales, Stock, Expenses, Customers, HRM, approved Reports, and own-store Invoice Settings (View/Edit only, no Delete).",
        assignableInAddUser: true,
        usersTotal: counts.CASHIER.total,
        usersActive: counts.CASHIER.active,
      },
      {
        code: UserRole.ACCOUNTANT,
        name: "Accountant",
        description: "View, Create & Edit access across Sales, Purchases, Finance & Accounts, People, HRM/Payroll, and all Reports (Delete, POS, Stock, Inventory, User Management & Settings restricted).",
        assignableInAddUser: true,
        usersTotal: (counts as any).ACCOUNTANT?.total || 0,
        usersActive: (counts as any).ACCOUNTANT?.active || 0,
      },
      {
        code: UserRole.INVENTORY,
        name: "Inventory",
        description: "View, Create & Edit access across Inventory (Products, Categories, Brands, Units, Barcode/QR), Stock Lifecycle, and Inventory Reports (Delete, POS, Sales, Purchases, Finance, People, HRM, Users & Settings restricted).",
        assignableInAddUser: true,
        usersTotal: counts.INVENTORY.total,
        usersActive: counts.INVENTORY.active,
      },
      {
        code: UserRole.SUPERVISOR,
        name: "Supervisor",
        description: "Strictly read-only access to Dashboard and all 12 approved Reports with Search, Filter, Print, PDF & Excel exports (POS, Add/Edit/Delete, and all operational modules restricted).",
        assignableInAddUser: true,
        usersTotal: counts.SUPERVISOR.total,
        usersActive: counts.SUPERVISOR.active,
      },
    ];

    const matrix = [
      { module: "Dashboard", SUPER_ADMIN: "Full Access", ADMIN: "Full Access", CASHIER: "No Access" },
      { module: "Products & Inventory", SUPER_ADMIN: "Full Access", ADMIN: "Business CRUD", CASHIER: "No Access" },
      { module: "Stock Management", SUPER_ADMIN: "Full Access", ADMIN: "Business CRUD", CASHIER: "No Access" },
      { module: "Sales & Purchases", SUPER_ADMIN: "Full Access", ADMIN: "Business CRUD", CASHIER: "POS Checkout Only" },
      { module: "Backdated Sales (sales.backdate)", SUPER_ADMIN: "Allowed", ADMIN: "Allowed", CASHIER: "Denied (Today Only unless granted)" },
      { module: "POS Checkout", SUPER_ADMIN: "Full Access", ADMIN: "Full Access", CASHIER: "Full Access" },
      { module: "Finance & Reports", SUPER_ADMIN: "Full Access", ADMIN: "Business Access", CASHIER: "No Access" },
      { module: "Customers & Suppliers", SUPER_ADMIN: "Full Access", ADMIN: "Business CRUD", CASHIER: "Checkout Lookup Only" },
      { module: "Stores & Warehouses", SUPER_ADMIN: "Full Access", ADMIN: "Permitted Operations", CASHIER: "No Access" },
      { module: "HRM", SUPER_ADMIN: "Full Access", ADMIN: "Permitted Operations", CASHIER: "No Access" },
      { module: "Add / Edit / Delete Users", SUPER_ADMIN: "Full Access", ADMIN: "No Access", CASHIER: "No Access" },
      { module: "Assign Admin / Cashier Roles", SUPER_ADMIN: "Full Access", ADMIN: "No Access", CASHIER: "No Access" },
      { module: "Roles & Permissions", SUPER_ADMIN: "Full Access", ADMIN: "No Access", CASHIER: "No Access" },
      { module: "Delete Account Requests", SUPER_ADMIN: "Full Access", ADMIN: "No Access", CASHIER: "No Access" },
      { module: "Invoice Settings", SUPER_ADMIN: "All Stores (View & Edit)", ADMIN: "All Stores (View & Edit)", CASHIER: "Assigned Store (View & Edit, No Delete)" },
      { module: "Security-Critical Settings", SUPER_ADMIN: "Full Access", ADMIN: "No Access", CASHIER: "No Access" },
      { module: "Logout", SUPER_ADMIN: "Allowed", ADMIN: "Allowed", CASHIER: "Allowed" },
    ];

    return {
      enforcementMode: "BACKEND_FIXED_POLICY",
      note: "Permissions are strictly enforced by backend RBAC middleware and cannot be altered by Admin or Cashier roles.",
      roles,
      matrix,
    };
  }

  async listDeleteAccountRequests(companyId: string) {
    const companyUsers = await prisma.user.findMany({
      where: { companyId },
      select: { id: true, name: true, email: true, avatar: true, isActive: true, role: { select: { name: true } } },
    });
    const userMap = new Map(companyUsers.map((u) => [u.id, u]));
    const companyUserIds = Array.from(userMap.keys());
    if (!companyUserIds.length) return { items: [], total: 0 };

    const logs = await prisma.auditLog.findMany({
      where: {
        entityType: "DELETE_ACCOUNT_REQUEST",
        entityId: { in: companyUserIds },
      },
      orderBy: { createdAt: "desc" },
    });

    // Fold latest review status onto each request
    const requestMap = new Map<string, any>();
    for (const log of [...logs].reverse()) {
      let parsed: any = {};
      try {
        parsed = log.newValues ? JSON.parse(log.newValues) : {};
      } catch {
        continue;
      }
      if (log.action === "DELETE_ACCOUNT_REQUEST_CREATED") {
        const u = log.entityId ? userMap.get(log.entityId) : null;
        requestMap.set(log.id, {
          id: log.id,
          userId: log.entityId,
          userName: u?.name || parsed.userName || "Unknown",
          userEmail: parsed.userEmail || u?.email || "—",
          userAvatar: u?.avatar || null,
          userRole: u ? resolveEffectiveRole(u.email, u.role.name as UserRole) : parsed.userRole || "—",
          reason: parsed.reason || "—",
          status: "PENDING",
          requestedAt: log.createdAt.toISOString(),
          reviewedAt: null,
          reviewNote: null,
        });
      } else if (log.action === "DELETE_ACCOUNT_REQUEST_REVIEWED" && parsed.requestId) {
        const existing = requestMap.get(parsed.requestId);
        if (existing) {
          existing.status = parsed.status || existing.status;
          existing.reviewedAt = log.createdAt.toISOString();
          existing.reviewNote = parsed.reviewNote || null;
        }
      }
    }

    const items = Array.from(requestMap.values()).sort(
      (a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime()
    );
    return { items, total: items.length };
  }

  async createDeleteAccountRequest(companyId: string, userId: string, reason: string) {
    const trimmedReason = String(reason || "").trim();
    if (trimmedReason.length < 5 || trimmedReason.length > 500) {
      throw new BadRequestError("Please provide a reason between 5 and 500 characters.");
    }

    const user = await prisma.user.findFirst({
      where: { id: userId, companyId },
      include: { role: { select: { name: true } } },
    });
    if (!user) throw new NotFoundError("User not found.");

    if (isPrimarySuperAdminEmail(user.email)) {
      throw new ForbiddenError("Primary Super Admin account cannot be requested for deletion.");
    }

    const effectiveRole = resolveEffectiveRole(user.email, user.role.name as UserRole);
    if (effectiveRole === UserRole.SUPER_ADMIN) {
      const count = await this.countActiveSuperAdmins(companyId);
      if (count <= 1) {
        throw new BadRequestError("The last active Super Admin cannot request account deletion.");
      }
    }

    const existing = await this.listDeleteAccountRequests(companyId);
    if (existing.items.some((r) => r.userId === userId && r.status === "PENDING")) {
      throw new BadRequestError("You already have a pending account deletion request.");
    }

    const created = await prisma.auditLog.create({
      data: {
        userId,
        action: "DELETE_ACCOUNT_REQUEST_CREATED",
        entityType: "DELETE_ACCOUNT_REQUEST",
        entityId: userId,
        newValues: JSON.stringify({
          userName: user.name,
          userEmail: user.email,
          userRole: effectiveRole,
          reason: trimmedReason,
          status: "PENDING",
        }),
      },
    });

    return {
      id: created.id,
      userId,
      userName: user.name,
      userEmail: user.email,
      userRole: effectiveRole,
      reason: trimmedReason,
      status: "PENDING",
      requestedAt: created.createdAt.toISOString(),
    };
  }

  async reviewDeleteAccountRequest(
    companyId: string,
    actorId: string,
    requestId: string,
    action: string,
    reviewNote?: string
  ) {
    const normalizedAction = String(action || "").trim().toUpperCase();
    if (normalizedAction !== "APPROVE" && normalizedAction !== "REJECT") {
      throw new BadRequestError("Action must be APPROVE or REJECT.");
    }

    const list = await this.listDeleteAccountRequests(companyId);
    const reqItem = list.items.find((r) => r.id === requestId);
    if (!reqItem) {
      throw new NotFoundError("Delete account request not found for this company.");
    }
    if (reqItem.status !== "PENDING") {
      throw new BadRequestError(`Request has already been ${reqItem.status.toLowerCase()}.`);
    }

    const nextStatus = normalizedAction === "APPROVE" ? "APPROVED_DEACTIVATED" : "REJECTED";

    if (normalizedAction === "APPROVE") {
      // Safe deactivation preserving all historical business & audit records
      await this.deactivateCompanyUser(companyId, actorId, reqItem.userId);
    }

    await prisma.auditLog.create({
      data: {
        userId: actorId,
        action: "DELETE_ACCOUNT_REQUEST_REVIEWED",
        entityType: "DELETE_ACCOUNT_REQUEST",
        entityId: reqItem.userId,
        newValues: JSON.stringify({
          requestId,
          status: nextStatus,
          reviewNote: String(reviewNote || "").trim() || null,
        }),
      },
    });

    return {
      id: requestId,
      userId: reqItem.userId,
      status: nextStatus,
      message:
        normalizedAction === "APPROVE"
          ? "Request approved. User account has been safely deactivated and active sessions revoked while preserving transaction history."
          : "Delete account request rejected.",
    };
  }
}

export const userService = new UserService();

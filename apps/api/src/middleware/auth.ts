import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "@dreamspos/database";
import { config } from "../config";
import { UserRole, hasPermission } from "@dreamspos/shared";
import { normalizeUserBranchScope } from "../utils/branchScope";

export const PRIMARY_SUPER_ADMIN_EMAIL = "hmsaqibmughal@gmail.com";

const deactivatedUserIds = new Set<string>();

export function markUserDeactivated(userId: string): void {
  deactivatedUserIds.add(userId);
}

export function markUserActivated(userId: string): void {
  deactivatedUserIds.delete(userId);
}

export function isPrimarySuperAdminEmail(email?: string | null): boolean {
  return (email || "").trim().toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL;
}

export function resolveEffectiveRole(
  email: string | undefined | null,
  role: UserRole | string,
  isSystemRole: boolean = true
): UserRole {
  if (isPrimarySuperAdminEmail(email)) {
    return UserRole.SUPER_ADMIN;
  }
  const normalized = String(role || "").trim().toUpperCase() as UserRole;
  // Never allow a non-system/custom role merely named "SUPER_ADMIN" to assume Super Admin privileges
  if (normalized === UserRole.SUPER_ADMIN && !isSystemRole) {
    return UserRole.CASHIER;
  }
  return normalized;
}

export function isGenuineSuperAdminActor(
  user?: { email?: string | null; role?: UserRole | string; isSystemRole?: boolean; isGenuineSuperAdmin?: boolean } | null
): boolean {
  if (!user) return false;
  if (isPrimarySuperAdminEmail(user.email)) return true;
  if (user.isGenuineSuperAdmin === false) return false;
  const role = String(user.role || "").trim().toUpperCase();
  if (role !== UserRole.SUPER_ADMIN) return false;
  if (user.isSystemRole === false) return false;
  return true;
}

export interface AuthenticatedUser {
  id: string;
  companyId: string;
  storeId?: string | null;
  branchScope?: "CENTRAL" | "SINGLE_STORE" | string | null;
  role: UserRole;
  isSystemRole?: boolean;
  isGenuineSuperAdmin?: boolean;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ success: false, message: "Unauthorized: Missing authentication token" });
    return;
  }

  const token = authHeader.split(" ")[1];
  try {
    const payload = jwt.verify(token, config.jwt.secret) as AuthenticatedUser;

    if (deactivatedUserIds.has(payload.id)) {
      res.status(401).json({ success: false, message: "Unauthorized: Account has been deactivated" });
      return;
    }

    if (process.env.NODE_ENV !== "test") {
      try {
        const dbUser = await prisma.user.findUnique({
          where: { id: payload.id },
          select: {
            isActive: true,
            email: true,
            storeId: true,
            branchScope: true,
            role: { select: { name: true, isSystem: true } },
          },
        });
        if (!dbUser || !dbUser.isActive) {
          res.status(401).json({ success: false, message: "Unauthorized: Account is inactive" });
          return;
        }
        const isSystem = Boolean(dbUser.role?.isSystem);
        payload.isSystemRole = isSystem;
        payload.role = resolveEffectiveRole(dbUser.email, dbUser.role.name as UserRole, isSystem);
        payload.isGenuineSuperAdmin = isGenuineSuperAdminActor({
          email: dbUser.email,
          role: payload.role,
          isSystemRole: isSystem,
        });
        payload.branchScope = normalizeUserBranchScope(payload.role, (dbUser as any).branchScope);
        payload.storeId = payload.branchScope === "CENTRAL" ? null : (dbUser.storeId ?? null);
      } catch {
        // Fail closed for SUPER_ADMIN claims if DB role verification is unavailable
        if (String(payload.role || "").toUpperCase() === UserRole.SUPER_ADMIN && !isPrimarySuperAdminEmail(payload.email)) {
          res.status(503).json({ success: false, message: "Unable to verify Super Admin authorization." });
          return;
        }
        payload.role = resolveEffectiveRole(payload.email, payload.role, true);
        payload.isGenuineSuperAdmin = isGenuineSuperAdminActor({
          email: payload.email,
          role: payload.role,
          isSystemRole: true,
        });
        payload.branchScope = normalizeUserBranchScope(payload.role, payload.branchScope);
      }
    } else {
      const isSystem = payload.isSystemRole !== false;
      payload.isSystemRole = isSystem;
      payload.role = resolveEffectiveRole(payload.email, payload.role, isSystem);
      payload.isGenuineSuperAdmin = isGenuineSuperAdminActor({
        email: payload.email,
        role: payload.role,
        isSystemRole: isSystem,
      });
      payload.branchScope = normalizeUserBranchScope(payload.role, payload.branchScope);
    }

    req.user = payload;
    next();
  } catch (err) {
    res.status(401).json({ success: false, message: "Unauthorized: Invalid or expired token" });
  }
};

export const requireGenuineSuperAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({ success: false, message: "Unauthorized" });
    return;
  }

  if (!isGenuineSuperAdminActor(req.user)) {
    res.status(403).json({
      success: false,
      message: "Forbidden: This module is strictly restricted to the Super Admin."
    });
    return;
  }

  next();
};

export const requireRoles = (allowedRoles: UserRole[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        message: "Forbidden: You lack necessary permissions to perform this action"
      });
      return;
    }

    next();
  };
};

export const requirePermission = (permission: string) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Unauthorized" });
      return;
    }

    if (!hasPermission(req.user.role, permission)) {
      res.status(403).json({
        success: false,
        message: `Forbidden: Missing required permission (${permission})`
      });
      return;
    }

    next();
  };
};

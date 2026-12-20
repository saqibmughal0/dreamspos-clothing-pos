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

export function resolveEffectiveRole(email: string | undefined | null, role: UserRole): UserRole {
  if (isPrimarySuperAdminEmail(email)) {
    return UserRole.SUPER_ADMIN;
  }
  return role;
}

export interface AuthenticatedUser {
  id: string;
  companyId: string;
  storeId?: string | null;
  branchScope?: "CENTRAL" | "SINGLE_STORE" | string | null;
  role: UserRole;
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
          select: { isActive: true, email: true, storeId: true, branchScope: true, role: { select: { name: true } } },
        });
        if (!dbUser || !dbUser.isActive) {
          res.status(401).json({ success: false, message: "Unauthorized: Account is inactive" });
          return;
        }
        payload.role = resolveEffectiveRole(dbUser.email, dbUser.role.name as UserRole);
        payload.branchScope = normalizeUserBranchScope(payload.role, (dbUser as any).branchScope);
        payload.storeId = payload.branchScope === "CENTRAL" ? null : (dbUser.storeId ?? null);
      } catch {
        // Fallback to token claims if DB lookup is temporarily unavailable
        payload.role = resolveEffectiveRole(payload.email, payload.role);
        payload.branchScope = normalizeUserBranchScope(payload.role, payload.branchScope);
      }
    } else {
      payload.role = resolveEffectiveRole(payload.email, payload.role);
      payload.branchScope = normalizeUserBranchScope(payload.role, payload.branchScope);
    }

    req.user = payload;
    next();
  } catch (err) {
    res.status(401).json({ success: false, message: "Unauthorized: Invalid or expired token" });
  }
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

import { Request, Response, NextFunction } from "express";

export interface MaintenanceModeState {
  active: boolean;
  reason: string | null;
  operationId: string | null;
  operationReference: string | null;
  startedAt: string | null;
}

let state: MaintenanceModeState = {
  active: false,
  reason: null,
  operationId: null,
  operationReference: null,
  startedAt: null,
};

export function getMaintenanceModeState(): MaintenanceModeState {
  return { ...state };
}

export function isMaintenanceModeActive(): boolean {
  return state.active;
}

export function enterMaintenanceMode(operationId: string, operationReference: string, reason: string): void {
  state = {
    active: true,
    reason,
    operationId,
    operationReference,
    startedAt: new Date().toISOString(),
  };
}

export function exitMaintenanceMode(operationId?: string): void {
  if (!operationId || state.operationId === operationId) {
    state = {
      active: false,
      reason: null,
      operationId: null,
      operationReference: null,
      startedAt: null,
    };
  }
}

/**
 * Controlled Maintenance Mode middleware:
 * When active during a database restore, blocks all business write operations (POST/PUT/PATCH/DELETE)
 * while permitting health checks, auth, and version-control operation status inspection.
 */
export function maintenanceModeGuard(req: Request, res: Response, next: NextFunction): void {
  if (!state.active) {
    next();
    return;
  }

  const p = req.path || "";
  const method = req.method.toUpperCase();

  // Always allow health checks and version-control maintenance endpoints
  if (
    p === "/" ||
    p === "/health" ||
    p === "/api/health" ||
    p.startsWith("/api/version-control") ||
    p.startsWith("/api/auth")
  ) {
    next();
    return;
  }

  // Block all business writes during maintenance window
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    res.status(503).json({
      success: false,
      code: "MAINTENANCE_MODE_ACTIVE",
      message:
        state.reason ||
        "ALFAPOS is currently in controlled maintenance mode for database restore. Please try again shortly.",
      maintenance: getMaintenanceModeState(),
    });
    return;
  }

  next();
}

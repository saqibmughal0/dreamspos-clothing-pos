import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { logger } from "../utils/logger";
import { AppError } from "../utils/errors";

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction
): void => {
  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error(`AppError [${err.statusCode}] at ${req.method} ${req.originalUrl}:`, err.message);
    }
    res.status(err.statusCode).json({
      success: false,
      message: err.message
    });
    return;
  }

  const isZodError =
    err instanceof ZodError ||
    (err?.name === "ZodError" && Array.isArray((err as any)?.errors || (err as any)?.issues));

  if (isZodError) {
    const issues = (err as any).errors || (err as any).issues || [];
    res.status(400).json({
      success: false,
      message: "Validation Error",
      errors: issues.map((e: any) => ({
        field: Array.isArray(e.path) ? e.path.join(".") : "",
        message: e.message
      }))
    });
    return;
  }

  // Handle generic errors with statusCode property attached
  if ((err as any).statusCode && typeof (err as any).statusCode === "number") {
    const status = (err as any).statusCode;
    if (status >= 500) {
      logger.error(`Error [${status}] at ${req.method} ${req.originalUrl}:`, err.message);
    }
    const extra: Record<string, any> = {};
    if ((err as any).code) extra.code = (err as any).code;
    if ((err as any).missingProducts) extra.missingProducts = (err as any).missingProducts;
    if ((err as any).pricingCategory) extra.pricingCategory = (err as any).pricingCategory;
    if ((err as any).pricingBasis) extra.pricingBasis = (err as any).pricingBasis;
    if ((err as any).pricingLabel) extra.pricingLabel = (err as any).pricingLabel;
    if ((err as any).pricingBasisLabel) extra.pricingBasisLabel = (err as any).pricingBasisLabel;
    if ((err as any).changes) extra.changes = (err as any).changes;
    res.status(status).json({
      success: false,
      message: err.message,
      ...extra,
    });
    return;
  }

  // Sanitize Prisma database/validation errors so internal queries, schemas, and local file paths never leak to clients
  const prismaCode = typeof (err as any)?.code === "string" ? (err as any).code : "";
  const isPrismaError =
    (typeof err?.name === "string" && err.name.startsWith("PrismaClient")) ||
    /^P\d{4}$/.test(prismaCode) ||
    (typeof err?.message === "string" && err.message.includes("Invalid `prisma.") || err?.message?.includes("Invalid `tx."));

  if (isPrismaError) {
    logger.error(`Database error [${prismaCode || err.name}] at ${req.method} ${req.originalUrl}:`, err.stack || err.message);
    if (prismaCode === "P2002") {
      const rawTarget = (err as any)?.meta?.target;
      const targetStr = Array.isArray(rawTarget)
        ? rawTarget.join(",").toLowerCase()
        : String(rawTarget || "").toLowerCase();

      let message = "A duplicate record already exists. Please check your input and try again.";
      if (targetStr.includes("barcode")) {
        message = "This barcode is already assigned to another product.";
      } else if (targetStr.includes("sku")) {
        message = "A product with this SKU already exists.";
      } else if (targetStr.includes("email")) {
        message = "A record with this email address already exists.";
      }

      res.status(409).json({
        success: false,
        message
      });
      return;
    }
    if (prismaCode === "P2003") {
      res.status(409).json({
        success: false,
        message: "This operation cannot be completed because the record is linked to existing data."
      });
      return;
    }
    if (prismaCode === "P2025") {
      res.status(404).json({
        success: false,
        message: "The requested record was not found."
      });
      return;
    }
    res.status(400).json({
      success: false,
      message: "Unable to complete the request. Please verify the entered values and try again."
    });
    return;
  }

  // Fallback for unexpected 500 errors
  logger.error(`Unhandled Exception at ${req.method} ${req.originalUrl}:`, err.stack || err.message);

  res.status(500).json({
    success: false,
    message: "An unexpected server error occurred. Please try again."
  });
};

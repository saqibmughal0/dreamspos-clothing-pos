import { Router, Request, Response, NextFunction } from "express";
import { prisma } from "@dreamspos/database";
import { authenticate, requireRoles, requireGenuineSuperAdmin } from "../../middleware/auth";
import { UserRole } from "@dreamspos/shared";

export const hrmRouter = Router();
hrmRouter.use(authenticate);
hrmRouter.use(
  requireRoles([
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.STORE_MANAGER,
    UserRole.CASHIER,
    UserRole.ACCOUNTANT,
  ])
);

const hrmWriteRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER];
const hrmEditRoles = [UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STORE_MANAGER, UserRole.ACCOUNTANT];
const hrmCreateRoles = [
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
  UserRole.STORE_MANAGER,
  UserRole.CASHIER,
  UserRole.ACCOUNTANT,
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d\s()-]{7,20}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_EMP_STATUSES = new Set(["ACTIVE", "INACTIVE"]);

function canViewSalary(role?: UserRole): boolean {
  return Boolean(role && hrmEditRoles.includes(role));
}

// --- DEPARTMENTS ---
hrmRouter.get("/departments", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const items = await prisma.department.findMany({
      where: { companyId },
      include: { _count: { select: { employees: true } } },
      orderBy: { name: "asc" }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

hrmRouter.get("/departments/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid department ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const department = await prisma.department.findFirst({
      where: { id, companyId },
      include: { _count: { select: { employees: true } } },
    });
    if (!department) {
      res.status(404).json({ success: false, message: "Department not found" });
      return;
    }
    res.json({ success: true, data: department });
  } catch (err) { next(err); }
});

hrmRouter.post("/departments", requireRoles(hrmCreateRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, code, description, isActive } = req.body || {};
    const trimmedName = typeof name === "string" ? name.trim() : "";
    if (!trimmedName) { res.status(400).json({ success: false, message: "Department name is required" }); return; }
    const trimmedCode = code !== undefined && code !== null ? String(code).trim() : "";
    if (trimmedCode) {
      const dup = await prisma.department.findFirst({
        where: { companyId, code: trimmedCode },
      });
      if (dup) {
        res.status(409).json({ success: false, message: `Department code "${trimmedCode}" is already in use.` });
        return;
      }
    }
    const created = await prisma.department.create({
      data: {
        companyId,
        name: trimmedName,
        code: trimmedCode || null,
        description: description ? String(description).trim() || null : null,
        isActive: isActive !== false,
      },
      include: { _count: { select: { employees: true } } },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

hrmRouter.put("/departments/:id", requireRoles(hrmEditRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid department ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const existing = await prisma.department.findFirst({ where: { id, companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Department not found" });
      return;
    }

    const { name, code, description, isActive } = req.body || {};
    if (name !== undefined && !String(name).trim()) {
      res.status(400).json({ success: false, message: "Department name cannot be empty." });
      return;
    }

    const nextCode = code !== undefined ? (code !== null ? String(code).trim() : "") : undefined;
    if (nextCode) {
      const dup = await prisma.department.findFirst({
        where: { companyId, code: nextCode, id: { not: existing.id } },
      });
      if (dup) {
        res.status(409).json({ success: false, message: `Department code "${nextCode}" is already in use.` });
        return;
      }
    }

    const updated = await prisma.department.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(nextCode !== undefined ? { code: nextCode || null } : {}),
        ...(description !== undefined ? { description: description ? String(description).trim() || null : null } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      },
      include: { _count: { select: { employees: true } } },
    });

    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

hrmRouter.delete("/departments/:id", requireRoles(hrmWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid department ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const existing = await prisma.department.findFirst({
      where: { id, companyId },
      include: { _count: { select: { employees: true } } },
    });
    if (!existing) { res.status(404).json({ success: false, message: "Department not found" }); return; }
    if ((existing._count?.employees ?? 0) > 0) {
      res.status(409).json({
        success: false,
        message: "Cannot delete department with assigned employees. Set status to Inactive instead.",
      });
      return;
    }
    await prisma.department.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Department deleted" });
  } catch (err) { next(err); }
});

// --- DESIGNATIONS ---
hrmRouter.get("/designations", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const items = await prisma.designation.findMany({
      where: { companyId },
      include: { _count: { select: { employees: true } } },
      orderBy: { name: "asc" }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

hrmRouter.get("/designations/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid designation ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const designation = await prisma.designation.findFirst({
      where: { id, companyId },
      include: { _count: { select: { employees: true } } },
    });
    if (!designation) {
      res.status(404).json({ success: false, message: "Designation not found" });
      return;
    }
    res.json({ success: true, data: designation });
  } catch (err) { next(err); }
});

hrmRouter.post("/designations", requireRoles(hrmCreateRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, description, isActive } = req.body || {};
    const trimmedName = typeof name === "string" ? name.trim() : "";
    if (!trimmedName) { res.status(400).json({ success: false, message: "Designation name is required" }); return; }
    const dup = await prisma.designation.findFirst({
      where: { companyId, name: trimmedName },
    });
    if (dup) {
      res.status(409).json({ success: false, message: `Designation "${trimmedName}" already exists.` });
      return;
    }
    const created = await prisma.designation.create({
      data: {
        companyId,
        name: trimmedName,
        description: description ? String(description).trim() || null : null,
        isActive: isActive !== false,
      },
      include: { _count: { select: { employees: true } } },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

hrmRouter.put("/designations/:id", requireRoles(hrmEditRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid designation ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const existing = await prisma.designation.findFirst({ where: { id, companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Designation not found" });
      return;
    }

    const { name, description, isActive } = req.body || {};
    const nextName = name !== undefined ? String(name).trim() : undefined;
    if (nextName !== undefined && !nextName) {
      res.status(400).json({ success: false, message: "Designation name cannot be empty." });
      return;
    }
    if (nextName && nextName.toLowerCase() !== existing.name.toLowerCase()) {
      const dup = await prisma.designation.findFirst({
        where: { companyId, name: nextName, id: { not: existing.id } },
      });
      if (dup) {
        res.status(409).json({ success: false, message: `Designation "${nextName}" already exists.` });
        return;
      }
    }

    const updated = await prisma.designation.update({
      where: { id: existing.id },
      data: {
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(description !== undefined ? { description: description ? String(description).trim() || null : null } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      },
      include: { _count: { select: { employees: true } } },
    });

    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

hrmRouter.delete("/designations/:id", requireRoles(hrmWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid designation ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const existing = await prisma.designation.findFirst({
      where: { id, companyId },
      include: { _count: { select: { employees: true } } },
    });
    if (!existing) { res.status(404).json({ success: false, message: "Designation not found" }); return; }
    if ((existing._count?.employees ?? 0) > 0) {
      res.status(409).json({
        success: false,
        message: "Cannot delete designation with assigned employees. Set status to Inactive instead.",
      });
      return;
    }
    await prisma.designation.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Designation deleted" });
  } catch (err) { next(err); }
});

// --- SHIFTS ---
const TIME_24H_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

hrmRouter.get("/shifts", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const items = await prisma.shift.findMany({
      where: { companyId },
      include: { _count: { select: { employees: true } } },
      orderBy: { name: "asc" },
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

hrmRouter.get("/shifts/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid shift ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const shift = await prisma.shift.findFirst({
      where: { id, companyId },
      include: { _count: { select: { employees: true } } },
    });
    if (!shift) {
      res.status(404).json({ success: false, message: "Shift not found" });
      return;
    }
    res.json({ success: true, data: shift });
  } catch (err) { next(err); }
});

hrmRouter.post("/shifts", requireRoles(hrmCreateRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, startTime, endTime, breakMinutes, isActive } = req.body || {};
    const trimmedName = typeof name === "string" ? name.trim() : "";
    if (!trimmedName || !startTime || !endTime) {
      res.status(400).json({ success: false, message: "Shift name, startTime, and endTime are required" });
      return;
    }
    const sTime = String(startTime).trim();
    const eTime = String(endTime).trim();
    if (!TIME_24H_RE.test(sTime) || !TIME_24H_RE.test(eTime)) {
      res.status(400).json({ success: false, message: "Start time and end time must be in HH:mm format." });
      return;
    }
    if (sTime === eTime) {
      res.status(400).json({ success: false, message: "Start time and end time cannot be identical." });
      return;
    }
    const brk = breakMinutes !== undefined && breakMinutes !== "" ? Number(breakMinutes) : 0;
    if (!Number.isFinite(brk) || !Number.isInteger(brk) || brk < 0 || brk > 720) {
      res.status(400).json({ success: false, message: "Break duration must be a whole number between 0 and 720 minutes." });
      return;
    }
    const dup = await prisma.shift.findFirst({ where: { companyId, name: trimmedName } });
    if (dup) {
      res.status(409).json({ success: false, message: `Shift "${trimmedName}" already exists.` });
      return;
    }
    const created = await prisma.shift.create({
      data: {
        companyId,
        name: trimmedName,
        startTime: sTime,
        endTime: eTime,
        breakMinutes: brk,
        isActive: isActive !== false,
      },
      include: { _count: { select: { employees: true } } },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

hrmRouter.put("/shifts/:id", requireRoles(hrmEditRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid shift ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const existing = await prisma.shift.findFirst({ where: { id, companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Shift not found" });
      return;
    }

    const { name, startTime, endTime, breakMinutes, isActive } = req.body || {};
    const nextName = name !== undefined ? String(name).trim() : existing.name;
    if (!nextName) {
      res.status(400).json({ success: false, message: "Shift name cannot be empty." });
      return;
    }
    if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
      const dup = await prisma.shift.findFirst({
        where: { companyId, name: nextName, id: { not: existing.id } },
      });
      if (dup) {
        res.status(409).json({ success: false, message: `Shift "${nextName}" already exists.` });
        return;
      }
    }

    const nextStart = startTime !== undefined ? String(startTime).trim() : existing.startTime;
    const nextEnd = endTime !== undefined ? String(endTime).trim() : existing.endTime;
    if (!TIME_24H_RE.test(nextStart) || !TIME_24H_RE.test(nextEnd)) {
      res.status(400).json({ success: false, message: "Start time and end time must be in HH:mm format." });
      return;
    }
    if (nextStart === nextEnd) {
      res.status(400).json({ success: false, message: "Start time and end time cannot be identical." });
      return;
    }

    const nextBreak = breakMinutes !== undefined && breakMinutes !== "" ? Number(breakMinutes) : existing.breakMinutes;
    if (!Number.isFinite(nextBreak) || !Number.isInteger(nextBreak) || nextBreak < 0 || nextBreak > 720) {
      res.status(400).json({ success: false, message: "Break duration must be a whole number between 0 and 720 minutes." });
      return;
    }

    const updated = await prisma.shift.update({
      where: { id: existing.id },
      data: {
        name: nextName,
        startTime: nextStart,
        endTime: nextEnd,
        breakMinutes: nextBreak,
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      },
      include: { _count: { select: { employees: true } } },
    });

    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

hrmRouter.delete("/shifts/:id", requireRoles(hrmWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid shift ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const existing = await prisma.shift.findFirst({
      where: { id, companyId },
      include: { _count: { select: { employees: true } } },
    });
    if (!existing) { res.status(404).json({ success: false, message: "Shift not found" }); return; }
    if ((existing._count?.employees ?? 0) > 0) {
      res.status(409).json({
        success: false,
        message: "Cannot delete shift assigned to employees. Set status to Inactive instead.",
      });
      return;
    }
    await prisma.shift.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Shift deleted" });
  } catch (err) { next(err); }
});

// --- EMPLOYEES ---
hrmRouter.get("/employees", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const showSalary = canViewSalary(req.user?.role);
    const items = await prisma.employee.findMany({
      where: { companyId },
      include: { department: true, designation: true, shift: true },
      orderBy: { createdAt: "desc" }
    });
    res.json({
      success: true,
      data: {
        items: items.map((e) => ({
          ...e,
          basicSalary: showSalary ? Number(e.basicSalary) : null,
        })),
      }
    });
  } catch (err) { next(err); }
});

hrmRouter.get("/employees/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid employee ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const showSalary = canViewSalary(req.user?.role);
    const employee = await prisma.employee.findFirst({
      where: { id, companyId },
      include: { department: true, designation: true, shift: true },
    });
    if (!employee) {
      res.status(404).json({ success: false, message: "Employee not found" });
      return;
    }
    res.json({
      success: true,
      data: {
        ...employee,
        basicSalary: showSalary ? Number(employee.basicSalary) : null,
      },
    });
  } catch (err) { next(err); }
});

hrmRouter.post("/employees", requireRoles(hrmCreateRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { firstName, lastName, empCode, email, phone, departmentId, designationId, shiftId, basicSalary, status } = req.body || {};
    const fName = typeof firstName === "string" ? firstName.trim() : "";
    const lName = typeof lastName === "string" ? lastName.trim() : "";
    if (!fName || !lName) {
      res.status(400).json({ success: false, message: "First name and last name are required" });
      return;
    }
    const trimmedEmail = email ? String(email).trim() : "";
    if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      res.status(400).json({ success: false, message: "Please provide a valid email address." });
      return;
    }
    const trimmedPhone = phone ? String(phone).trim() : "";
    if (trimmedPhone && !PHONE_RE.test(trimmedPhone)) {
      res.status(400).json({ success: false, message: "Please provide a valid phone number (7-20 digits)." });
      return;
    }
    const showSalary = canViewSalary(req.user?.role);
    const salaryNum = showSalary && basicSalary !== undefined && basicSalary !== "" ? Number(basicSalary) : 0;
    if (Number.isNaN(salaryNum) || salaryNum < 0) {
      res.status(400).json({ success: false, message: "Basic salary must be 0 or greater." });
      return;
    }
    const normalizedStatus = status ? String(status).trim().toUpperCase() : "ACTIVE";
    if (!VALID_EMP_STATUSES.has(normalizedStatus)) {
      res.status(400).json({ success: false, message: "Status must be ACTIVE or INACTIVE." });
      return;
    }
    const created = await prisma.employee.create({
      data: {
        companyId,
        firstName: fName,
        lastName: lName,
        empCode: empCode ? String(empCode).trim().toUpperCase() : "EMP-" + Date.now().toString().slice(-5),
        email: trimmedEmail || null,
        phone: trimmedPhone || null,
        departmentId: departmentId || null,
        designationId: designationId || null,
        shiftId: shiftId || null,
        basicSalary: salaryNum,
        status: normalizedStatus,
      }
    });
    res.status(201).json({
      success: true,
      data: { ...created, basicSalary: showSalary ? Number(created.basicSalary) : null },
    });
  } catch (err: any) {
    if (err?.code === "P2002") {
      res.status(409).json({ success: false, message: "An employee with this Employee ID already exists." });
      return;
    }
    next(err);
  }
});

hrmRouter.put("/employees/:id", requireRoles(hrmEditRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid employee ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const existing = await prisma.employee.findFirst({ where: { id, companyId } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Employee not found" });
      return;
    }

    const { firstName, lastName, empCode, email, phone, departmentId, designationId, shiftId, basicSalary, status } = req.body || {};

    if (firstName !== undefined && !String(firstName).trim()) {
      res.status(400).json({ success: false, message: "First name cannot be empty." });
      return;
    }
    if (lastName !== undefined && !String(lastName).trim()) {
      res.status(400).json({ success: false, message: "Last name cannot be empty." });
      return;
    }
    if (email !== undefined && email !== null && String(email).trim() !== "") {
      if (!EMAIL_RE.test(String(email).trim())) {
        res.status(400).json({ success: false, message: "Please provide a valid email address." });
        return;
      }
    }
    if (phone !== undefined && phone !== null && String(phone).trim() !== "") {
      if (!PHONE_RE.test(String(phone).trim())) {
        res.status(400).json({ success: false, message: "Please provide a valid phone number (7-20 digits)." });
        return;
      }
    }
    if (basicSalary !== undefined && basicSalary !== null && basicSalary !== "") {
      const sal = Number(basicSalary);
      if (Number.isNaN(sal) || sal < 0) {
        res.status(400).json({ success: false, message: "Basic salary must be 0 or greater." });
        return;
      }
    }
    if (status !== undefined) {
      const normalizedStatus = String(status).trim().toUpperCase();
      if (!VALID_EMP_STATUSES.has(normalizedStatus)) {
        res.status(400).json({ success: false, message: "Status must be ACTIVE or INACTIVE." });
        return;
      }
    }

    // Validate company ownership of optional relational IDs
    if (departmentId) {
      const dep = await prisma.department.findFirst({ where: { id: String(departmentId), companyId } });
      if (!dep) {
        res.status(400).json({ success: false, message: "Invalid department selected." });
        return;
      }
    }
    if (designationId) {
      const des = await prisma.designation.findFirst({ where: { id: String(designationId), companyId } });
      if (!des) {
        res.status(400).json({ success: false, message: "Invalid designation selected." });
        return;
      }
    }
    if (shiftId) {
      const sh = await prisma.shift.findFirst({ where: { id: String(shiftId), companyId } });
      if (!sh) {
        res.status(400).json({ success: false, message: "Invalid shift selected." });
        return;
      }
    }

    // Check empCode uniqueness if changed
    const normalizedCode = empCode !== undefined ? String(empCode).trim().toUpperCase() : undefined;
    if (normalizedCode !== undefined) {
      if (!normalizedCode) {
        res.status(400).json({ success: false, message: "Employee ID cannot be empty." });
        return;
      }
      if (normalizedCode !== existing.empCode) {
        const dup = await prisma.employee.findFirst({
          where: { companyId, empCode: normalizedCode, id: { not: existing.id } },
        });
        if (dup) {
          res.status(409).json({ success: false, message: `Employee ID "${normalizedCode}" is already in use.` });
          return;
        }
      }
    }

    // Only update Employee record; historical Payroll, Attendance & Leave records remain untouched
    const updated = await prisma.employee.update({
      where: { id: existing.id },
      data: {
        ...(firstName !== undefined ? { firstName: String(firstName).trim() } : {}),
        ...(lastName !== undefined ? { lastName: String(lastName).trim() } : {}),
        ...(normalizedCode !== undefined ? { empCode: normalizedCode } : {}),
        ...(email !== undefined ? { email: email ? String(email).trim() || null : null } : {}),
        ...(phone !== undefined ? { phone: phone ? String(phone).trim() || null : null } : {}),
        ...(departmentId !== undefined ? { departmentId: departmentId || null } : {}),
        ...(designationId !== undefined ? { designationId: designationId || null } : {}),
        ...(shiftId !== undefined ? { shiftId: shiftId || null } : {}),
        ...(basicSalary !== undefined && basicSalary !== "" ? { basicSalary: Number(basicSalary) } : {}),
        ...(status !== undefined ? { status: String(status).trim().toUpperCase() } : {}),
      },
      include: { department: true, designation: true, shift: true },
    });

    res.json({
      success: true,
      data: { ...updated, basicSalary: Number(updated.basicSalary) },
    });
  } catch (err: any) {
    if (err?.code === "P2002") {
      res.status(409).json({ success: false, message: "Employee ID is already in use." });
      return;
    }
    next(err);
  }
});

hrmRouter.delete("/employees/:id", requireRoles(hrmWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = String(req.params.id);
    if (!UUID_RE.test(id)) {
      res.status(400).json({ success: false, message: "Invalid employee ID." });
      return;
    }
    const companyId = req.user!.companyId;
    const existing = await prisma.employee.findFirst({
      where: { id, companyId },
      include: { _count: { select: { payrolls: true, attendances: true, leaves: true } } },
    });
    if (!existing) { res.status(404).json({ success: false, message: "Employee not found" }); return; }
    const linked =
      (existing._count?.payrolls ?? 0) +
      (existing._count?.attendances ?? 0) +
      (existing._count?.leaves ?? 0);
    if (linked > 0) {
      res.status(409).json({
        success: false,
        message: "Cannot delete employee with existing payroll, attendance, or leave history. Set status to INACTIVE instead.",
      });
      return;
    }
    await prisma.employee.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Employee deleted" });
  } catch (err) { next(err); }
});

// --- ATTENDANCE ---
hrmRouter.get("/attendance", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const items = await prisma.attendance.findMany({
      where: { companyId },
      include: { employee: true },
      orderBy: { date: "desc" }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

hrmRouter.post("/attendance", requireRoles(hrmCreateRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { employeeId, date, clockIn, clockOut, status, notes } = req.body;
    if (!employeeId) { res.status(400).json({ success: false, message: "Employee is required" }); return; }
    const created = await prisma.attendance.create({
      data: {
        companyId,
        employeeId,
        date: date ? new Date(date) : new Date(),
        clockIn: clockIn ? new Date(clockIn) : new Date(),
        clockOut: clockOut ? new Date(clockOut) : null,
        status: status || "PRESENT",
        notes: notes || null
      }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

hrmRouter.put("/attendance/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.attendance.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Attendance record not found" }); return; }
    const { date, clockIn, clockOut, status, notes } = req.body;
    const updated = await prisma.attendance.update({
      where: { id: existing.id },
      data: {
        ...(date !== undefined ? { date: new Date(date) } : {}),
        ...(clockIn !== undefined ? { clockIn: clockIn ? new Date(clockIn) : existing.clockIn } : {}),
        ...(clockOut !== undefined ? { clockOut: clockOut ? new Date(clockOut) : null } : {}),
        ...(status !== undefined ? { status: String(status).trim().toUpperCase() } : {}),
        ...(notes !== undefined ? { notes: notes ? String(notes).trim() : null } : {}),
      },
      include: { employee: true },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "ATTENDANCE_UPDATED",
        entityType: "ATTENDANCE",
        entityId: updated.id,
        oldValues: JSON.stringify({ status: existing.status, clockIn: existing.clockIn, clockOut: existing.clockOut }),
        newValues: JSON.stringify({ status: updated.status, clockIn: updated.clockIn, clockOut: updated.clockOut }),
      },
    }).catch(() => {});
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

hrmRouter.delete("/attendance/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.attendance.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Attendance record not found" }); return; }
    await prisma.attendance.delete({ where: { id: existing.id } });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "ATTENDANCE_DELETED",
        entityType: "ATTENDANCE",
        entityId: existing.id,
        oldValues: JSON.stringify({ employeeId: existing.employeeId, date: existing.date, status: existing.status }),
      },
    }).catch(() => {});
    res.json({ success: true, message: "Attendance record deleted" });
  } catch (err) { next(err); }
});

// --- LEAVE TYPES & LEAVES ---
hrmRouter.get("/leave-types", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const items = await prisma.leaveType.findMany({ where: { companyId }, orderBy: { name: "asc" } });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

hrmRouter.post("/leave-types", requireRoles(hrmEditRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, daysAllowed, isPaid } = req.body;
    if (!name) { res.status(400).json({ success: false, message: "Leave type name is required" }); return; }
    const created = await prisma.leaveType.create({
      data: { companyId, name: String(name).trim(), daysAllowed: Number(daysAllowed || 12), isPaid: isPaid !== false }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

hrmRouter.put("/leave-types/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.leaveType.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Leave type not found" }); return; }
    const { name, daysAllowed, isPaid } = req.body;
    const updated = await prisma.leaveType.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined && String(name).trim() ? { name: String(name).trim() } : {}),
        ...(daysAllowed !== undefined ? { daysAllowed: Math.max(0, Number(daysAllowed)) } : {}),
        ...(isPaid !== undefined ? { isPaid: Boolean(isPaid) } : {}),
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "LEAVE_TYPE_UPDATED",
        entityType: "LEAVE_TYPE",
        entityId: updated.id,
        oldValues: JSON.stringify({ name: existing.name, daysAllowed: existing.daysAllowed, isPaid: existing.isPaid }),
        newValues: JSON.stringify({ name: updated.name, daysAllowed: updated.daysAllowed, isPaid: updated.isPaid }),
      },
    }).catch(() => {});
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

hrmRouter.delete("/leave-types/:id", requireRoles(hrmWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.leaveType.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Leave type not found" }); return; }
    await prisma.leaveType.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Leave type deleted" });
  } catch (err) { next(err); }
});

hrmRouter.get("/leaves", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const items = await prisma.leaveRequest.findMany({
      where: { companyId },
      include: { employee: true, leaveType: true },
      orderBy: { createdAt: "desc" }
    });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

hrmRouter.post("/leaves", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { employeeId, leaveTypeId, startDate, endDate, days, reason } = req.body;
    if (!employeeId || !leaveTypeId || !startDate || !endDate) {
      res.status(400).json({ success: false, message: "Employee, leave type, start date, and end date are required" });
      return;
    }
    const created = await prisma.leaveRequest.create({
      data: {
        companyId,
        employeeId,
        leaveTypeId,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        days: Number(days || 1),
        reason: reason || null
      }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

hrmRouter.patch("/leaves/:id/status", requireRoles(hrmWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.leaveRequest.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Leave request not found" }); return; }
    const updated = await prisma.leaveRequest.update({
      where: { id: existing.id },
      data: { status: req.body.status || "APPROVED" }
    });
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

hrmRouter.put("/leaves/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.leaveRequest.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Leave request not found" }); return; }
    const { leaveTypeId, startDate, endDate, days, reason, status } = req.body;
    const updated = await prisma.leaveRequest.update({
      where: { id: existing.id },
      data: {
        ...(leaveTypeId !== undefined ? { leaveTypeId } : {}),
        ...(startDate !== undefined ? { startDate: new Date(startDate) } : {}),
        ...(endDate !== undefined ? { endDate: new Date(endDate) } : {}),
        ...(days !== undefined ? { days: Math.max(1, Number(days)) } : {}),
        ...(reason !== undefined ? { reason: reason ? String(reason).trim() : null } : {}),
        ...(status !== undefined ? { status: String(status).trim().toUpperCase() } : {}),
      },
      include: { employee: true, leaveType: true },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "LEAVE_REQUEST_UPDATED",
        entityType: "LEAVE_REQUEST",
        entityId: updated.id,
        oldValues: JSON.stringify({ status: existing.status, startDate: existing.startDate, endDate: existing.endDate }),
        newValues: JSON.stringify({ status: updated.status, startDate: updated.startDate, endDate: updated.endDate }),
      },
    }).catch(() => {});
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

hrmRouter.delete("/leaves/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.leaveRequest.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Leave request not found" }); return; }
    await prisma.leaveRequest.delete({ where: { id: existing.id } });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "LEAVE_REQUEST_DELETED",
        entityType: "LEAVE_REQUEST",
        entityId: existing.id,
        oldValues: JSON.stringify({ employeeId: existing.employeeId, status: existing.status, days: existing.days }),
      },
    }).catch(() => {});
    res.json({ success: true, message: "Leave request deleted" });
  } catch (err) { next(err); }
});

// --- HOLIDAYS ---
hrmRouter.get("/holidays", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const items = await prisma.holiday.findMany({ where: { companyId }, orderBy: { fromDate: "asc" } });
    res.json({ success: true, data: { items } });
  } catch (err) { next(err); }
});

hrmRouter.post("/holidays", requireRoles(hrmCreateRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { name, fromDate, toDate, description } = req.body;
    if (!name || !fromDate || !toDate) { res.status(400).json({ success: false, message: "Name, fromDate, and toDate are required" }); return; }
    const created = await prisma.holiday.create({
      data: { companyId, name: String(name).trim(), fromDate: new Date(fromDate), toDate: new Date(toDate), description: description || null }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

hrmRouter.put("/holidays/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.holiday.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Holiday not found" }); return; }
    const { name, fromDate, toDate, description } = req.body;
    const updated = await prisma.holiday.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined && String(name).trim() ? { name: String(name).trim() } : {}),
        ...(fromDate !== undefined ? { fromDate: new Date(fromDate) } : {}),
        ...(toDate !== undefined ? { toDate: new Date(toDate) } : {}),
        ...(description !== undefined ? { description: description ? String(description).trim() : null } : {}),
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "HOLIDAY_UPDATED",
        entityType: "HOLIDAY",
        entityId: updated.id,
        oldValues: JSON.stringify({ name: existing.name, fromDate: existing.fromDate, toDate: existing.toDate }),
        newValues: JSON.stringify({ name: updated.name, fromDate: updated.fromDate, toDate: updated.toDate }),
      },
    }).catch(() => {});
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

hrmRouter.delete("/holidays/:id", requireRoles(hrmWriteRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.holiday.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Holiday not found" }); return; }
    await prisma.holiday.delete({ where: { id: existing.id } });
    res.json({ success: true, message: "Holiday deleted" });
  } catch (err) { next(err); }
});

// --- PAYROLL ---
hrmRouter.get("/payrolls", requireRoles(hrmEditRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const items = await prisma.payroll.findMany({
      where: { companyId },
      include: {
        employee: {
          include: {
            department: { select: { id: true, name: true } },
            designation: { select: { id: true, name: true } },
            shift: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ year: "desc" }, { month: "desc" }]
    });
    res.json({
      success: true,
      data: {
        items: items.map(p => ({
          ...p,
          basicSalary: Number(p.basicSalary),
          allowances: Number(p.allowances),
          deductions: Number(p.deductions),
          netSalary: Number(p.netSalary)
        }))
      }
    });
  } catch (err) { next(err); }
});

hrmRouter.post("/payrolls", requireRoles(hrmEditRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const { employeeId, month, year, basicSalary, allowances = 0, deductions = 0 } = req.body;
    if (!employeeId || !month || !year) { res.status(400).json({ success: false, message: "Employee, month, and year are required" }); return; }
    const basic = Number(basicSalary || 0);
    const allow = Number(allowances || 0);
    const ded = Number(deductions || 0);
    const net = Math.max(0, basic + allow - ded);
    const created = await prisma.payroll.create({
      data: { companyId, employeeId, month: Number(month), year: Number(year), basicSalary: basic, allowances: allow, deductions: ded, netSalary: net }
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) { next(err); }
});

hrmRouter.patch("/payrolls/:id/pay", requireRoles(hrmEditRoles), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.payroll.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Payroll record not found" }); return; }
    if (String(existing.status || "").toUpperCase() === "PAID") {
      res.status(409).json({ success: false, message: "This payroll record has already been marked as PAID." });
      return;
    }
    const updated = await prisma.payroll.update({
      where: { id: existing.id },
      data: { status: "PAID", paidAt: new Date() }
    });
    res.json({ success: true, data: updated });
  } catch (err) { next(err); }
});

hrmRouter.put("/payrolls/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.payroll.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Payroll record not found" }); return; }
    if (String(existing.status || "").toUpperCase() === "PAID") {
      res.status(409).json({
        success: false,
        message: "Paid payroll records cannot be edited directly. Void the paid payroll with a reason and generate a corrected entry to preserve payroll audit history.",
      });
      return;
    }
    const basic = req.body.basicSalary !== undefined ? Number(req.body.basicSalary) : Number(existing.basicSalary);
    const allow = req.body.allowances !== undefined ? Number(req.body.allowances) : Number(existing.allowances);
    const ded = req.body.deductions !== undefined ? Number(req.body.deductions) : Number(existing.deductions);
    if (!Number.isFinite(basic) || basic < 0 || !Number.isFinite(allow) || allow < 0 || !Number.isFinite(ded) || ded < 0) {
      res.status(400).json({ success: false, message: "Basic salary, allowances, and deductions must be non-negative numbers." });
      return;
    }
    const net = Math.max(0, basic + allow - ded);
    const updated = await prisma.payroll.update({
      where: { id: existing.id },
      data: {
        ...(req.body.month !== undefined ? { month: Number(req.body.month) } : {}),
        ...(req.body.year !== undefined ? { year: Number(req.body.year) } : {}),
        basicSalary: basic,
        allowances: allow,
        deductions: ded,
        netSalary: net,
      },
      include: { employee: { include: { department: true, designation: true } } },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "PAYROLL_UPDATED",
        entityType: "PAYROLL",
        entityId: updated.id,
        oldValues: JSON.stringify({
          basicSalary: Number(existing.basicSalary),
          allowances: Number(existing.allowances),
          deductions: Number(existing.deductions),
          netSalary: Number(existing.netSalary),
        }),
        newValues: JSON.stringify({ basicSalary: basic, allowances: allow, deductions: ded, netSalary: net }),
      },
    }).catch(() => {});
    res.json({
      success: true,
      data: {
        ...updated,
        basicSalary: Number(updated.basicSalary),
        allowances: Number(updated.allowances),
        deductions: Number(updated.deductions),
        netSalary: Number(updated.netSalary),
      },
    });
  } catch (err) { next(err); }
});

hrmRouter.delete("/payrolls/:id", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const existing = await prisma.payroll.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Payroll record not found" }); return; }
    if (String(existing.status || "").toUpperCase() === "PAID") {
      res.status(409).json({
        success: false,
        message: "Paid payroll records cannot be permanently deleted. Use Void Payroll with a mandatory reason to preserve financial audit history.",
      });
      return;
    }
    await prisma.payroll.delete({ where: { id: existing.id } });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "PAYROLL_DELETED",
        entityType: "PAYROLL",
        entityId: existing.id,
        oldValues: JSON.stringify({
          employeeId: existing.employeeId,
          month: existing.month,
          year: existing.year,
          netSalary: Number(existing.netSalary),
          status: existing.status,
        }),
      },
    }).catch(() => {});
    res.json({ success: true, message: "Pending payroll record deleted." });
  } catch (err) { next(err); }
});

hrmRouter.post("/payrolls/:id/void", requireGenuineSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = req.user!.companyId;
    const reason = String(req.body?.reason || "").trim();
    if (reason.length < 3) {
      res.status(400).json({ success: false, message: "A mandatory void reason (at least 3 characters) is required." });
      return;
    }
    const existing = await prisma.payroll.findFirst({ where: { id: String(req.params.id), companyId } });
    if (!existing) { res.status(404).json({ success: false, message: "Payroll record not found" }); return; }
    if (String(existing.status || "").toUpperCase() === "VOIDED") {
      res.status(409).json({ success: false, message: "This payroll record has already been voided." });
      return;
    }
    const updated = await prisma.payroll.update({
      where: { id: existing.id },
      data: { status: "VOIDED" },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user!.id,
        action: "PAYROLL_VOIDED",
        entityType: "PAYROLL",
        entityId: existing.id,
        oldValues: JSON.stringify({ status: existing.status, netSalary: Number(existing.netSalary) }),
        newValues: JSON.stringify({ status: "VOIDED", reason }),
      },
    }).catch(() => {});
    res.json({ success: true, message: "Payroll record voided safely.", data: updated });
  } catch (err) { next(err); }
});

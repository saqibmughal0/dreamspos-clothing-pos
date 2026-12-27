import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import EmployeePayslipModal, {
  buildEmployeePayslipPrintHtml,
  buildPayslipPdfFilename,
  normalizePayslipData,
} from "./EmployeePayslipModal";

const MOCK_SETTINGS = {
  shopName: "M. Bilal Collections",
  address: "First Floor Canal Point Near EURO Store Lahore.",
  whatsapp: "03214040470",
  email: "info@bilalofficial.com",
  website: "www.bilalofficial.com",
};

const PAID_PAYROLL = {
  id: "pay-1",
  month: 12,
  year: 2026,
  basicSalary: 50000,
  allowances: 5000,
  deductions: 2500,
  netSalary: 52500,
  status: "PAID",
  paidAt: "2026-12-27T10:00:00.000Z",
  employee: {
    empCode: "EMP-001",
    firstName: "Usman",
    lastName: "Ali",
    department: { name: "Sales" },
    designation: { name: "Senior Cashier" },
  },
};

const UNPAID_PAYROLL = {
  id: "pay-2",
  month: 11,
  year: 2026,
  basicSalary: 40000,
  allowances: 0,
  deductions: 0,
  netSalary: 40000,
  status: "PENDING",
  paidAt: null,
  employee: {
    empCode: "EMP-002",
    firstName: "Ayesha",
    lastName: "Khan",
  },
};

describe("EmployeePayslipModal — Branding, Data Accuracy, Print & PDF", () => {
  it("generates exact PDF filename format Payslip-[EmployeeID]-[Month]-[Year].pdf", () => {
    expect(buildPayslipPdfFilename(PAID_PAYROLL)).toBe("Payslip-EMP-001-December-2026.pdf");
    expect(buildPayslipPdfFilename(UNPAID_PAYROLL)).toBe("Payslip-EMP-002-November-2026.pdf");
  });

  it("preserves actual saved payroll values and omits missing optional fields", () => {
    const paid = normalizePayslipData(PAID_PAYROLL);
    expect(paid.employeeName).toBe("Usman Ali");
    expect(paid.employeeId).toBe("EMP-001");
    expect(paid.department).toBe("Sales");
    expect(paid.designation).toBe("Senior Cashier");
    expect(paid.grossSalary).toBe(55000);
    expect(paid.totalDeductions).toBe(2500);
    expect(paid.netSalary).toBe(52500);
    expect(paid.isPaid).toBe(true);
    expect(paid.statusLabel).toBe("Paid");
    expect(paid.paymentDate).toBe("27/12/2026");

    const unpaid = normalizePayslipData(UNPAID_PAYROLL);
    expect(unpaid.department).toBeNull();
    expect(unpaid.designation).toBeNull();
    expect(unpaid.paymentDate).toBeNull();
    expect(unpaid.isPaid).toBe(false);
    expect(unpaid.statusLabel).toBe("Unpaid");
  });

  it("renders branded A4 preview with Stock Transfer Slip visual elements, Paid/Unpaid badges, and 3 signatures", () => {
    const paidHtml = renderToStaticMarkup(
      <EmployeePayslipModal
        payroll={PAID_PAYROLL}
        businessSettings={MOCK_SETTINGS}
        onClose={vi.fn()}
      />
    );

    expect(paidHtml).toContain("Employee Payslip — Usman Ali (December 2026)");
    expect(paidHtml).toContain("M. BILAL COLLECTIONS");
    expect(paidHtml).toContain("EMPLOYEE PAYSLIP");
    expect(paidHtml).toContain("EMP-001");
    expect(paidHtml).toContain("Sales");
    expect(paidHtml).toContain("Senior Cashier");
    expect(paidHtml).toContain("Rs 50,000.00");
    expect(paidHtml).toContain("Rs 5,000.00");
    expect(paidHtml).toContain("Rs 2,500.00");
    expect(paidHtml).toContain("Rs 52,500.00");
    expect(paidHtml).toContain("Prepared By");
    expect(paidHtml).toContain("Authorized By");
    expect(paidHtml).toContain("Employee Signature");
    expect(paidHtml).toContain("Confidential — Employee Payroll Document");
    expect(paidHtml).toContain("Download PDF");
    expect(paidHtml).toContain("Print");

    const unpaidHtml = renderToStaticMarkup(
      <EmployeePayslipModal
        payroll={UNPAID_PAYROLL}
        businessSettings={MOCK_SETTINGS}
        onClose={vi.fn()}
      />
    );
    expect(unpaidHtml).toContain("Unpaid");
    expect(unpaidHtml).not.toContain("Payment Date");
    expect(unpaidHtml).not.toContain("Department");
  });

  it("generates isolated A4 portrait print HTML without modal controls or app chrome", () => {
    const html = buildEmployeePayslipPrintHtml(
      { outerHTML: '<div id="employee-payslip-printable">EMPLOYEE PAYSLIP Usman Ali</div>' },
      "Employee Payslip - Usman Ali"
    );
    expect(html).toContain("size: A4 portrait;");
    expect(html).toContain("margin: 12mm;");
    expect(html).toContain("EMPLOYEE PAYSLIP Usman Ali");
    expect(html).not.toContain("Download PDF");
    expect(html).not.toContain("modal-footer");
  });
});

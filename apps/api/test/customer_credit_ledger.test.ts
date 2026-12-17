import { describe, it, expect, vi, beforeEach } from "vitest";
import { UserRole } from "@dreamspos/shared";

const { mockState, mockPrisma } = vi.hoisted(() => {
const mockState: any = {
  customers: new Map<string, any>(),
  sales: new Map<string, any>(),
  customerPayments: new Map<string, any>(),
  allocations: new Map<string, any>(),
  ledgerEntries: [] as any[],
  auditLogs: [] as any[],
  idCounter: 1,
};

const nextId = (prefix: string) => `${prefix}-${mockState.idCounter++}`;

const mockPrisma: any = {
  $transaction: vi.fn(async (cb: any) => cb(mockPrisma)),
  customer: {
    findFirst: vi.fn(async ({ where }: any) => {
      for (const c of mockState.customers.values()) {
        if (where?.id && c.id !== where.id) continue;
        if (where?.companyId && c.companyId !== where.companyId) continue;
        return {
          ...c,
          sales: Array.from(mockState.sales.values())
            .filter((s: any) => s.customerId === c.id && s.companyId === c.companyId)
            .map((s: any) => ({
              ...s,
              paymentAllocations: Array.from(mockState.allocations.values()).filter((a: any) => a.saleId === s.id && a.status === "ACTIVE"),
            })),
          customerPayments: Array.from(mockState.customerPayments.values()).filter((p: any) => p.customerId === c.id),
          ledgerEntries: mockState.ledgerEntries.filter((e: any) => e.customerId === c.id),
        };
      }
      return null;
    }),
    findMany: vi.fn(async ({ where }: any) => {
      return Array.from(mockState.customers.values())
        .filter((c: any) => (!where?.companyId || c.companyId === where.companyId) && (!where?.id || c.id === where.id))
        .map((c: any) => ({
          ...c,
          sales: Array.from(mockState.sales.values())
            .filter((s: any) => s.customerId === c.id && s.companyId === c.companyId)
            .map((s: any) => ({
              ...s,
              paymentAllocations: Array.from(mockState.allocations.values()).filter((a: any) => a.saleId === s.id && a.status === "ACTIVE"),
            })),
          customerPayments: Array.from(mockState.customerPayments.values()).filter((p: any) => p.customerId === c.id && p.status === "POSTED"),
          ledgerEntries: mockState.ledgerEntries.filter((e: any) => e.customerId === c.id),
        }));
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const c = mockState.customers.get(where.id);
      if (!c) throw new Error("Customer not found");
      for (const [k, v] of Object.entries(data)) {
        if (v && typeof v === "object" && "increment" in (v as any)) {
          c[k] = Number(c[k] || 0) + Number((v as any).increment);
        } else if (v && typeof v === "object" && "decrement" in (v as any)) {
          c[k] = Number(c[k] || 0) - Number((v as any).decrement);
        } else {
          c[k] = v;
        }
      }
      return { ...c };
    }),
  },
  sale: {
    findFirst: vi.fn(async ({ where }: any) => {
      for (const s of mockState.sales.values()) {
        if (where?.id && s.id !== where.id) continue;
        if (where?.companyId && s.companyId !== where.companyId) continue;
        if (where?.customerId && s.customerId !== where.customerId) continue;
        return { ...s };
      }
      return null;
    }),
    findMany: vi.fn(async ({ where }: any) => {
      return Array.from(mockState.sales.values())
        .filter((s: any) => {
          if (where?.companyId && s.companyId !== where.companyId) return false;
          if (where?.customerId && typeof where.customerId === "string" && s.customerId !== where.customerId) return false;
          if (where?.dueAmount?.gt !== undefined && !(Number(s.dueAmount) > where.dueAmount.gt)) return false;
          if (where?.status?.notIn && where.status.notIn.includes(s.status)) return false;
          return true;
        })
        .sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((s: any) => ({
          ...s,
          customer: mockState.customers.get(s.customerId) || null,
          store: { id: s.storeId || "store-1", name: "Main Store" },
          paymentAllocations: Array.from(mockState.allocations.values()).filter((a: any) => a.saleId === s.id && a.status === "ACTIVE"),
        }));
    }),
    count: vi.fn(async () => mockState.sales.size),
    create: vi.fn(async ({ data }: any) => {
      const id = nextId("sale");
      const record = {
        id,
        companyId: data.companyId,
        storeId: data.storeId,
        customerId: data.customerId,
        cashierId: data.cashierId,
        invoiceNumber: data.invoiceNumber,
        channel: data.channel || "POS",
        subtotal: Number(data.subtotal),
        discountAmount: Number(data.discountAmount || 0),
        taxAmount: Number(data.taxAmount || 0),
        shippingFee: Number(data.shippingFee || 0),
        totalAmount: Number(data.totalAmount),
        paidAmount: Number(data.paidAmount || 0),
        dueAmount: Number(data.dueAmount || 0),
        status: data.status || "COMPLETED",
        paymentStatus: data.paymentStatus || "PAID",
        dueDate: data.dueDate || null,
        notes: data.notes || null,
        createdAt: new Date(Date.now() + mockState.sales.size * 5000),
        items: (data.items?.create || []).map((i: any) => ({ ...i, product: { name: "Test Garment" } })),
        payments: data.payments?.create || [],
        returns: [],
        customer: mockState.customers.get(data.customerId) || null,
        cashier: { id: data.cashierId, name: "Cashier", email: "cashier@bilal.com" },
      };
      mockState.sales.set(id, record);
      return record;
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const s = mockState.sales.get(where.id);
      if (!s) throw new Error("Sale not found");
      Object.assign(s, data);
      return { ...s };
    }),
  },
  customerPayment: {
    findFirst: vi.fn(async ({ where }: any) => {
      for (const p of mockState.customerPayments.values()) {
        if (where?.id && p.id !== where.id) continue;
        if (where?.companyId && p.companyId !== where.companyId) continue;
        if (where?.idempotencyKey && p.idempotencyKey !== where.idempotencyKey) continue;
        if (where?.customerId && p.customerId !== where.customerId) continue;
        if (where?.status && p.status !== where.status) continue;
        return {
          ...p,
          customer: mockState.customers.get(p.customerId),
          receivedBy: { id: p.receivedById, name: "Admin" },
          allocations: Array.from(mockState.allocations.values())
            .filter((a: any) => a.customerPaymentId === p.id && a.status === "ACTIVE")
            .map((a: any) => ({ ...a, sale: mockState.sales.get(a.saleId) })),
        };
      }
      return null;
    }),
    findUnique: vi.fn(async ({ where }: any) => {
      const p = mockState.customerPayments.get(where.id);
      if (!p) return null;
      return {
        ...p,
        customer: mockState.customers.get(p.customerId),
        receivedBy: { id: p.receivedById, name: "Admin" },
        allocations: Array.from(mockState.allocations.values())
          .filter((a: any) => a.customerPaymentId === p.id)
          .map((a: any) => ({ ...a, sale: mockState.sales.get(a.saleId) })),
      };
    }),
    findMany: vi.fn(async ({ where }: any) => {
      return Array.from(mockState.customerPayments.values())
        .filter((p: any) => {
          if (where?.companyId && p.companyId !== where.companyId) return false;
          if (where?.customerId && p.customerId !== where.customerId) return false;
          if (where?.status && p.status !== where.status) return false;
          return true;
        })
        .map((p: any) => ({
          ...p,
          customer: mockState.customers.get(p.customerId),
          receivedBy: { id: p.receivedById, name: "Admin" },
          allocations: Array.from(mockState.allocations.values())
            .filter((a: any) => a.customerPaymentId === p.id)
            .map((a: any) => ({ ...a, sale: mockState.sales.get(a.saleId) })),
        }));
    }),
    aggregate: vi.fn(async ({ where }: any) => {
      const matching = Array.from(mockState.customerPayments.values()).filter((p: any) => {
        if (where?.companyId && p.companyId !== where.companyId) return false;
        if (where?.customerId && p.customerId !== where.customerId) return false;
        if (where?.status && p.status !== where.status) return false;
        return true;
      });
      return {
        _sum: {
          amount: matching.reduce((s: number, p: any) => s + Number(p.amount), 0),
          allocatedAmount: matching.reduce((s: number, p: any) => s + Number(p.allocatedAmount), 0),
          advanceAmount: matching.reduce((s: number, p: any) => s + Number(p.advanceAmount), 0),
        },
        _count: { id: matching.length },
      };
    }),
    create: vi.fn(async ({ data }: any) => {
      const id = nextId("cpay");
      const rec = { id, ...data, createdAt: new Date() };
      mockState.customerPayments.set(id, rec);
      return rec;
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const p = mockState.customerPayments.get(where.id);
      Object.assign(p, data);
      return { ...p };
    }),
  },
  customerPaymentAllocation: {
    create: vi.fn(async ({ data }: any) => {
      const id = nextId("alloc");
      const rec = { id, ...data, createdAt: new Date() };
      mockState.allocations.set(id, rec);
      return rec;
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const a = mockState.allocations.get(where.id);
      Object.assign(a, data);
      return { ...a };
    }),
  },
  customerLedgerEntry: {
    findFirst: vi.fn(async ({ where, orderBy }: any) => {
      let list = mockState.ledgerEntries.filter((e: any) => {
        if (where?.companyId && e.companyId !== where.companyId) return false;
        if (where?.customerId && e.customerId !== where.customerId) return false;
        if (where?.idempotencyKey && e.idempotencyKey !== where.idempotencyKey) return false;
        return true;
      });
      if (orderBy) {
        list = [...list].sort((a, b) => b.effectiveDate.getTime() - a.effectiveDate.getTime() || b.createdAt.getTime() - a.createdAt.getTime());
      }
      return list[0] || null;
    }),
    findMany: vi.fn(async ({ where }: any) => {
      return mockState.ledgerEntries
        .filter((e: any) => {
          if (where?.companyId && e.companyId !== where.companyId) return false;
          if (where?.customerId && e.customerId !== where.customerId) return false;
          if (where?.effectiveDate?.gte && e.effectiveDate < where.effectiveDate.gte) return false;
          if (where?.effectiveDate?.lte && e.effectiveDate > where.effectiveDate.lte) return false;
          if (where?.entryType && e.entryType !== where.entryType) return false;
          return true;
        })
        .sort((a: any, b: any) => a.effectiveDate.getTime() - b.effectiveDate.getTime() || a.createdAt.getTime() - b.createdAt.getTime())
        .map((e: any) => ({ ...e, store: { id: "store-1", name: "Main Store" }, createdBy: { id: "u1", name: "Admin" } }));
    }),
    aggregate: vi.fn(async ({ where }: any) => {
      const list = mockState.ledgerEntries.filter((e: any) => {
        if (where?.companyId && e.companyId !== where.companyId) return false;
        if (where?.customerId && e.customerId !== where.customerId) return false;
        if (where?.effectiveDate?.lt && !(e.effectiveDate < where.effectiveDate.lt)) return false;
        return true;
      });
      return {
        _sum: {
          debit: list.reduce((s: number, e: any) => s + Number(e.debit || 0), 0),
          credit: list.reduce((s: number, e: any) => s + Number(e.credit || 0), 0),
        },
      };
    }),
    create: vi.fn(async ({ data }: any) => {
      const rec = { id: nextId("ldg"), ...data, createdAt: new Date(Date.now() + mockState.ledgerEntries.length * 10) };
      mockState.ledgerEntries.push(rec);
      return rec;
    }),
    update: vi.fn(async ({ where, data }: any) => {
      const e = mockState.ledgerEntries.find((x: any) => x.id === where.id);
      if (e) Object.assign(e, data);
      return e;
    }),
  },
  payment: {
    aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })),
  },
  cashRegisterSession: {
    findFirst: vi.fn(async () => ({
      id: "sess-1",
      registerId: "reg-1",
      userId: "user-admin",
      status: "OPEN",
      register: { id: "reg-1", storeId: "11111111-1111-1111-1111-111111111111" },
    })),
  },
  warehouse: {
    findFirst: vi.fn(async () => ({ id: "wh-1", name: "Main Warehouse" })),
  },
  product: {
    findFirst: vi.fn(async () => ({ id: "22222222-2222-2222-2222-222222222222", name: "Luxury Suit", costPrice: 1000, isActive: true })),
  },
  stockBalance: {
    updateMany: vi.fn(async () => ({ count: 1 })),
  },
  stockMovement: {
    create: vi.fn(async () => ({})),
  },
  setting: {
    findMany: vi.fn(async () => []),
  },
  auditLog: {
    create: vi.fn(async ({ data }: any) => {
      mockState.auditLogs.push(data);
      return data;
    }),
  },
};
return { mockState, mockPrisma };
});

vi.mock("@dreamspos/database", () => ({ prisma: mockPrisma }));

import { posService } from "../src/modules/pos/pos.service";
import { customerCreditService } from "../src/modules/customer-credit/customerCredit.service";
import { requirePermission } from "../src/middleware/auth";
import { customerCreditController } from "../src/modules/customer-credit/customerCredit.controller";

const COMPANY_ID = "comp-1";
const STORE_ID = "11111111-1111-1111-1111-111111111111";
const PRODUCT_ID = "22222222-2222-2222-2222-222222222222";
const AHMED_ID = "33333333-3333-3333-3333-333333333333";

function mockRes() {
  const res: any = { statusCode: 200, body: null };
  res.status = vi.fn((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json = vi.fn((payload: any) => {
    res.body = payload;
    return res;
  });
  return res;
}

function seedCustomer(overrides: any = {}) {
  const cust = {
    id: AHMED_ID,
    companyId: COMPANY_ID,
    name: "Ahmed Traders",
    phone: "03001234567",
    email: "ahmed@traders.pk",
    creditLimit: 0,
    openingBalance: 0,
    currentBalance: 0,
    advanceBalance: 0,
    discountType: "PERCENTAGE",
    discountPercent: 0,
    allowCredit: true,
    defaultDueDays: 30,
    blockCreditIfOverdue: false,
    allowCreditOverride: true,
    defaultAllocationMethod: "FIFO",
    creditAccountStatus: "ACTIVE",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
  mockState.customers.set(cust.id, cust);
  return cust;
}

describe("Customer Credit, Outstanding Dues, Payment Collection & Lifetime Ledger", () => {
  beforeEach(() => {
    mockState.customers.clear();
    mockState.sales.clear();
    mockState.customerPayments.clear();
    mockState.allocations.clear();
    mockState.ledgerEntries.length = 0;
    mockState.auditLogs.length = 0;
    mockState.idCounter = 1;
  });

  it("Core Acceptance Tests 1–8: Full Ahmed Traders credit, partial, installment, settlement & continuous ledger lifecycle", async () => {
    // Test 1: Create customer with zero balance
    seedCustomer();
    const initialSummary = await customerCreditService.getCustomerFinancialSummary(COMPANY_ID, AHMED_ID);
    expect(initialSummary.summary.totalOutstanding).toBe(0);

    // Test 2: Sale #1 — Rs. 150,000 with Rs. 50,000 paid -> outstanding Rs. 100,000, status PARTIAL
    const sale1 = await posService.checkout(COMPANY_ID, "user-admin", {
      storeId: STORE_ID,
      customerId: AHMED_ID,
      channel: "POS" as any,
      items: [{ productId: PRODUCT_ID, quantity: 10, unitPrice: 15000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [{ method: "CASH" as any, amount: 50000 }],
      useAdvanceAmount: 0,
    });
    expect(sale1.totalAmount).toBe(150000);
    expect(sale1.paidAmount).toBe(50000);
    expect(sale1.dueAmount).toBe(100000);
    expect(sale1.paymentStatus).toBe("PARTIAL");
    expect(mockState.customers.get(AHMED_ID).currentBalance).toBe(100000);

    // Test 3: Sale #2 — Rs. 200,000 full credit (Rs. 0 paid) -> outstanding Rs. 300,000, status DUE
    const sale2 = await posService.checkout(COMPANY_ID, "user-admin", {
      storeId: STORE_ID,
      customerId: AHMED_ID,
      channel: "POS" as any,
      items: [{ productId: PRODUCT_ID, quantity: 20, unitPrice: 10000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [],
      useAdvanceAmount: 0,
    });
    expect(sale2.totalAmount).toBe(200000);
    expect(sale2.paidAmount).toBe(0);
    expect(sale2.dueAmount).toBe(200000);
    expect(sale2.paymentStatus).toBe("DUE");
    expect(sale2.customerCreditSummary?.previousOutstanding).toBe(100000);
    expect(sale2.customerCreditSummary?.totalOutstandingAfter).toBe(300000);
    expect(mockState.customers.get(AHMED_ID).currentBalance).toBe(300000);

    // Test 4: Installment #1 — Receive Rs. 50,000 -> outstanding Rs. 250,000 (FIFO allocates to Sale #1)
    const pay1 = await customerCreditService.receivePayment(COMPANY_ID, "user-admin", STORE_ID, {
      customerId: AHMED_ID,
      amount: 50000,
      paymentMethod: "CASH",
      allocationMethod: "FIFO",
      idempotencyKey: "inst-1",
    });
    expect(Number(pay1.payment.newBalance)).toBe(250000);
    expect(mockState.sales.get(sale1.saleId).dueAmount).toBe(50000);

    // Test 5: Installment #2 — Receive Rs. 100,000 -> outstanding Rs. 150,000 (FIFO clears Sale #1 & pays Rs. 50k on Sale #2)
    const pay2 = await customerCreditService.receivePayment(COMPANY_ID, "user-admin", STORE_ID, {
      customerId: AHMED_ID,
      amount: 100000,
      paymentMethod: "BANK_TRANSFER",
      allocationMethod: "FIFO",
      idempotencyKey: "inst-2",
    });
    expect(Number(pay2.payment.newBalance)).toBe(150000);
    expect(mockState.sales.get(sale1.saleId).paymentStatus).toBe("PAID");
    expect(mockState.sales.get(sale1.saleId).dueAmount).toBe(0);
    expect(mockState.sales.get(sale2.saleId).paymentStatus).toBe("PARTIAL");
    expect(mockState.sales.get(sale2.saleId).dueAmount).toBe(150000);

    // Test 6: Final Settlement — Receive Rs. 150,000 -> outstanding Rs. 0, all invoices PAID
    const pay3 = await customerCreditService.receivePayment(COMPANY_ID, "user-admin", STORE_ID, {
      customerId: AHMED_ID,
      amount: 150000,
      paymentMethod: "JAZZCASH",
      allocationMethod: "FIFO",
      idempotencyKey: "inst-3",
    });
    expect(Number(pay3.payment.newBalance)).toBe(0);
    expect(mockState.sales.get(sale2.saleId).paymentStatus).toBe("PAID");
    expect(mockState.sales.get(sale2.saleId).dueAmount).toBe(0);

    // Test 7: Verify all original ledger entries remain permanently intact (never deleted after settlement)
    const ledgerBeforeNew = await customerCreditService.getCustomerLedger(COMPANY_ID, AHMED_ID, { preset: "ALL_TIME" });
    expect(ledgerBeforeNew.entries.length).toBe(6); // INV1, PAY1, INV2, RCP1, RCP2, RCP3
    expect(ledgerBeforeNew.closingBalance).toBe(0);

    // Test 8: New credit purchase Rs. 80,000 -> outstanding becomes Rs. 80,000 on the same continuous ledger
    const sale3 = await posService.checkout(COMPANY_ID, "user-admin", {
      storeId: STORE_ID,
      customerId: AHMED_ID,
      channel: "POS" as any,
      items: [{ productId: PRODUCT_ID, quantity: 8, unitPrice: 10000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [],
      useAdvanceAmount: 0,
    });
    expect(sale3.dueAmount).toBe(80000);
    const ledgerAfterNew = await customerCreditService.getCustomerLedger(COMPANY_ID, AHMED_ID, { preset: "ALL_TIME" });
    expect(ledgerAfterNew.entries.length).toBe(7);
    expect(ledgerAfterNew.closingBalance).toBe(80000);
    expect(mockState.customers.get(AHMED_ID).currentBalance).toBe(80000);
  });

  it("Overpayment creates separate Customer Advance, can be utilized at POS checkout, and refunded with authorization", async () => {
    seedCustomer();
    await posService.checkout(COMPANY_ID, "user-admin", {
      storeId: STORE_ID,
      customerId: AHMED_ID,
      channel: "POS" as any,
      items: [{ productId: PRODUCT_ID, quantity: 1, unitPrice: 10000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [],
      useAdvanceAmount: 0,
    });

    // Overpay Rs. 15,000 against Rs. 10,000 due -> Rs. 10,000 settles invoice, Rs. 5,000 goes to advanceBalance
    const res = await customerCreditService.receivePayment(COMPANY_ID, "user-admin", STORE_ID, {
      customerId: AHMED_ID,
      amount: 15000,
      paymentMethod: "CASH",
      excessHandling: "ADVANCE",
    });
    expect(Number(res.payment.allocatedAmount)).toBe(10000);
    expect(Number(res.payment.advanceAmount)).toBe(5000);
    expect(mockState.customers.get(AHMED_ID).currentBalance).toBe(0);
    expect(mockState.customers.get(AHMED_ID).advanceBalance).toBe(5000);

    // Utilize Rs. 3,000 advance on a Rs. 8,000 purchase -> Rs. 5,000 remaining due, Rs. 2,000 advance left
    const nextSale = await posService.checkout(COMPANY_ID, "user-admin", {
      storeId: STORE_ID,
      customerId: AHMED_ID,
      channel: "POS" as any,
      items: [{ productId: PRODUCT_ID, quantity: 1, unitPrice: 8000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [],
      useAdvanceAmount: 3000,
    });
    expect(nextSale.advanceUsed).toBe(3000);
    expect(nextSale.dueAmount).toBe(5000);
    expect(mockState.customers.get(AHMED_ID).advanceBalance).toBe(2000);

    // Refund remaining Rs. 2,000 advance
    const refund = await customerCreditService.refundAdvance(COMPANY_ID, "user-admin", STORE_ID, AHMED_ID, {
      amount: 2000,
      paymentMethod: "CASH",
      reason: "Customer requested advance refund",
    });
    expect(refund.remainingAdvance).toBe(0);
    expect(mockState.customers.get(AHMED_ID).advanceBalance).toBe(0);
  });

  it("Enforces walk-in no-credit rule, credit limit block, and authorized manager/admin override", async () => {
    // Walk-in customer cannot buy on credit
    await expect(
      posService.checkout(COMPANY_ID, "user-admin", {
        storeId: STORE_ID,
        customerId: null,
        channel: "POS" as any,
        items: [{ productId: PRODUCT_ID, quantity: 1, unitPrice: 5000, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [],
        useAdvanceAmount: 0,
      })
    ).rejects.toThrow(/Walk-in customer/i);

    // Credit limit Rs. 50,000: Cashier blocked on Rs. 60,000 even if override requested
    seedCustomer({ creditLimit: 50000 });
    await expect(
      posService.checkout(
        COMPANY_ID,
        "user-cashier",
        {
          storeId: STORE_ID,
          customerId: AHMED_ID,
          channel: "POS" as any,
          items: [{ productId: PRODUCT_ID, quantity: 1, unitPrice: 60000, discountAmount: 0, taxAmount: 0 }],
          orderDiscount: 0,
          shippingFee: 0,
          payments: [],
          useAdvanceAmount: 0,
          allowCreditOverride: true,
        },
        UserRole.CASHIER
      )
    ).rejects.toThrow(/Credit limit exceeded/i);

    // Store Manager authorized override succeeds and writes AuditLog
    const overrideSale = await posService.checkout(
      COMPANY_ID,
      "user-mgr",
      {
        storeId: STORE_ID,
        customerId: AHMED_ID,
        channel: "POS" as any,
        items: [{ productId: PRODUCT_ID, quantity: 1, unitPrice: 60000, discountAmount: 0, taxAmount: 0 }],
        orderDiscount: 0,
        shippingFee: 0,
        payments: [],
        useAdvanceAmount: 0,
        allowCreditOverride: true,
        overrideReason: "Approved seasonal wholesale order",
      },
      UserRole.STORE_MANAGER
    );
    expect(overrideSale.dueAmount).toBe(60000);
    expect(mockState.auditLogs.some((l: any) => l.action === "CUSTOMER_CREDIT_LIMIT_OVERRIDE")).toBe(true);
  });

  it("Supports idempotent payments, payment reversal, pending/cleared cheques, aging buckets, and RBAC", async () => {
    seedCustomer();
    const sale = await posService.checkout(COMPANY_ID, "user-admin", {
      storeId: STORE_ID,
      customerId: AHMED_ID,
      channel: "POS" as any,
      items: [{ productId: PRODUCT_ID, quantity: 1, unitPrice: 40000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [],
      useAdvanceAmount: 0,
      dueDate: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString(),
    });

    // Aging report classifies 45 days overdue into DAYS_31_60
    const aging = await customerCreditService.getReceivablesReport(COMPANY_ID, "AGING", {});
    expect((aging as any).buckets.days31To60).toBe(40000);

    // Idempotency key prevents duplicate posting
    const first = await customerCreditService.receivePayment(COMPANY_ID, "user-admin", STORE_ID, {
      customerId: AHMED_ID,
      amount: 15000,
      paymentMethod: "CASH",
      idempotencyKey: "dup-check-1",
    });
    const replay = await customerCreditService.receivePayment(COMPANY_ID, "user-admin", STORE_ID, {
      customerId: AHMED_ID,
      amount: 15000,
      paymentMethod: "CASH",
      idempotencyKey: "dup-check-1",
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(mockState.sales.get(sale.saleId).dueAmount).toBe(25000);

    // Reversal restores invoice due back to Rs. 40,000
    await customerCreditService.reversePayment(COMPANY_ID, "user-admin", first.payment.id, "Entered wrong receipt");
    expect(mockState.sales.get(sale.saleId).dueAmount).toBe(40000);
    expect(mockState.customers.get(AHMED_ID).currentBalance).toBe(40000);

    // Pending cheque does not settle until marked CLEARED
    const pendingCheque = await customerCreditService.receivePayment(COMPANY_ID, "user-admin", STORE_ID, {
      customerId: AHMED_ID,
      amount: 20000,
      paymentMethod: "CHEQUE",
      chequeNumber: "CHQ-9981",
      chequeStatus: "PENDING",
    });
    expect(pendingCheque.payment.status).toBe("PENDING");
    expect(mockState.sales.get(sale.saleId).dueAmount).toBe(40000);

    await customerCreditService.updateChequeStatus(COMPANY_ID, "user-admin", pendingCheque.payment.id, "CLEARED");
    expect(mockState.sales.get(sale.saleId).dueAmount).toBe(20000);

    // RBAC check: WAREHOUSE_STAFF cannot access customer credit dashboard (403)
    const permMiddleware = requirePermission("customers.credit.view");
    const whRes = mockRes();
    const whNext = vi.fn();
    permMiddleware({ user: { id: "user-wh", companyId: COMPANY_ID, role: UserRole.WAREHOUSE_STAFF, email: "wh@bilal.com" } } as any, whRes, whNext);
    expect(whRes.statusCode).toBe(403);
    expect(whNext).not.toHaveBeenCalled();

    // ADMIN passes permission check and receives dashboard summary (200)
    const adminRes = mockRes();
    const adminNext = vi.fn();
    permMiddleware({ user: { id: "user-admin", companyId: COMPANY_ID, role: UserRole.ADMIN, email: "admin@bilal.com" } } as any, adminRes, adminNext);
    expect(adminNext).toHaveBeenCalled();

    const dashRes = mockRes();
    await customerCreditController.getDashboard(
      { user: { id: "user-admin", companyId: COMPANY_ID, role: UserRole.ADMIN, email: "admin@bilal.com" }, query: {} } as any,
      dashRes,
      vi.fn()
    );
    expect(dashRes.statusCode).toBe(200);
    expect(dashRes.body.data.kpis.totalOutstandingReceivables).toBe(20000);
  });

  it("Supports manual invoice allocation validation, date-range opening balance, and idempotent historical backfill", async () => {
    seedCustomer();
    const s1 = await posService.checkout(COMPANY_ID, "user-admin", {
      storeId: STORE_ID,
      customerId: AHMED_ID,
      channel: "POS" as any,
      items: [{ productId: PRODUCT_ID, quantity: 1, unitPrice: 30000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [],
      useAdvanceAmount: 0,
    });
    const s2 = await posService.checkout(COMPANY_ID, "user-admin", {
      storeId: STORE_ID,
      customerId: AHMED_ID,
      channel: "POS" as any,
      items: [{ productId: PRODUCT_ID, quantity: 1, unitPrice: 50000, discountAmount: 0, taxAmount: 0 }],
      orderDiscount: 0,
      shippingFee: 0,
      payments: [],
      useAdvanceAmount: 0,
    });

    // Reject manual allocation exceeding invoice due
    await expect(
      customerCreditService.receivePayment(COMPANY_ID, "user-admin", STORE_ID, {
        customerId: AHMED_ID,
        amount: 40000,
        paymentMethod: "CASH",
        allocationMethod: "MANUAL",
        allocations: [{ saleId: s1.saleId, amount: 35000 }],
      })
    ).rejects.toThrow(/exceeds remaining due/i);

    // Valid manual allocation directly to second invoice (s2)
    await customerCreditService.receivePayment(COMPANY_ID, "user-admin", STORE_ID, {
      customerId: AHMED_ID,
      amount: 25000,
      paymentMethod: "EASYPAISA",
      allocationMethod: "MANUAL",
      allocations: [{ saleId: s2.saleId, amount: 25000 }],
    });
    expect(mockState.sales.get(s1.saleId).dueAmount).toBe(30000);
    expect(mockState.sales.get(s2.saleId).dueAmount).toBe(25000);

    // Historical backfill dry-run skips already posted entries cleanly (idempotent)
    const dryRun = await customerCreditService.backfillHistoricalLedger(COMPANY_ID, { dryRun: true });
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.plannedEntries).toBe(0);
    expect(dryRun.skippedExisting).toBeGreaterThanOrEqual(2);
  });
});

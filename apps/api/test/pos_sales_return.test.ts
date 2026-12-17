import { describe, it, expect, vi, beforeEach } from "vitest";
import { prisma } from "@dreamspos/database";
import { UserRole } from "@dreamspos/shared";
import { SaleService } from "../src/modules/sales/sale.service";
import { storeInvoiceSettingsService } from "../src/modules/settings/storeInvoiceSettings.service";

describe("POS Sales Return — Calculation, Stock Isolation, Register/Finance & Return Receipt", () => {
  const saleService = new SaleService();
  const companyId = "comp-bilal";
  const canalStoreId = "store-canal";
  const azamStoreId = "store-azam";
  const cashierId = "cashier-canal-1";

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(storeInvoiceSettingsService, "resolveSaleInvoiceSnapshot").mockResolvedValue({
      storeAddressSnapshot: "First Floor Canal Point, Lahore",
      storePhoneSnapshot: "042-35711111",
      storeWhatsappSnapshot: "03214040470",
      invoiceSettingsSnapshot: "{}",
      invoiceSettings: {
        storeId: canalStoreId,
        storeName: "Canal Point",
        storeAddress: "First Floor Canal Point, Lahore",
        phone: "042-35711111",
        whatsapp: "03214040470",
        email: "canal@bilalofficial.com",
        website: "www.bilalofficial.com",
        logo: "",
        receiptHeaderMessage: "",
        receiptFooterMessage: "Thank you!",
        showInvoiceBarcode: true,
        showCashierName: true,
        showCustomerName: true,
        policyTerms: "",
      },
    });
  });

  function buildReturnTx(saleOverride: any, opts: { activeSessionId?: string; sameShift?: boolean } = {}) {
    const stockUpsertSpy = vi.fn().mockResolvedValue({});
    const stockMoveSpy = vi.fn().mockResolvedValue({ id: "mv-1" });
    const saleUpdateSpy = vi.fn().mockResolvedValue({});
    const cashOutUpdateSpy = vi.fn().mockResolvedValue({});
    const accountUpdateSpy = vi.fn().mockResolvedValue({ count: 1 });
    const customerUpdateSpy = vi.fn().mockResolvedValue({});
    const ledgerCreateSpy = vi.fn().mockResolvedValue({});

    const activeSessId = opts.activeSessionId ?? "sess-today";
    const tx: any = {
      cashRegisterSession: {
        findFirst: vi.fn().mockResolvedValue({
          id: activeSessId,
          register: { id: "reg-1", name: "REG 01", terminalId: "REG-01", storeId: canalStoreId },
        }),
        update: cashOutUpdateSpy,
      },
      sale: {
        findFirst: vi.fn().mockResolvedValue({
          id: "sale-1",
          companyId,
          storeId: canalStoreId,
          registerSessionId: opts.sameShift ? activeSessId : "sess-yesterday",
          invoiceNumber: "INV-20261216-0001",
          status: "COMPLETED",
          subtotal: 4000,
          discountAmount: 400, // 10% overall discount -> net total 3600
          taxAmount: 0,
          totalAmount: 3600,
          paidAmount: 3600,
          dueAmount: 0,
          customerId: null,
          customer: null,
          store: { id: canalStoreId, name: "Canal Point" },
          cashier: { id: cashierId, name: "Canal Cashier" },
          returns: [],
          items: [
            {
              id: "si-1",
              productId: "prod-1",
              variantId: null,
              quantity: 2,
              unitPrice: 2200, // original selling price (even if current catalog price changed!)
              discountAmount: 400, // Rs 200/pc item discount -> line total 4000
              taxAmount: 0,
              totalPrice: 4000,
              product: { id: "prod-1", name: "Silk Kurta", articleCode: "ART-01", sku: "KRT-01", sellingPrice: 9999 },
              variant: null,
              returnItems: [],
            },
          ],
          ...saleOverride,
        }),
        update: saleUpdateSpy,
      },
      warehouse: {
        findFirst: vi.fn().mockResolvedValue({ id: "wh-canal", storeId: canalStoreId }),
        findMany: vi.fn().mockResolvedValue([{ id: "wh-canal", storeId: canalStoreId, isActive: true }]),
      },
      salesReturn: {
        create: vi.fn().mockImplementation(async ({ data }: any) => ({
          id: "ret-1",
          ...data,
          createdAt: new Date("2026-12-17T07:30:00Z"),
          items: data.items.create,
        })),
      },
      stockBalance: { upsert: stockUpsertSpy },
      stockMovement: { create: stockMoveSpy },
      account: { updateMany: accountUpdateSpy },
      customer: { update: customerUpdateSpy, findFirst: vi.fn().mockResolvedValue({ currentBalance: 1000, advanceBalance: 0 }) },
      customerLedgerEntry: { findFirst: vi.fn().mockResolvedValue(null), create: ledgerCreateSpy },
      user: { findUnique: vi.fn().mockResolvedValue({ id: cashierId, name: "Canal Cashier", email: "canal@test.local" }) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };

    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn: any) => fn(tx));
    return { tx, stockUpsertSpy, stockMoveSpy, saleUpdateSpy, cashOutUpdateSpy, accountUpdateSpy, customerUpdateSpy };
  }

  it("1. Calculates partial return from original invoice net price (item + overall discount), restocks sellable item, updates register & cash account, and returns receipt payload", async () => {
    const { stockUpsertSpy, stockMoveSpy, cashOutUpdateSpy, accountUpdateSpy } = buildReturnTx({});

    // Returning 1 of 2 pcs: lineTotal=4000 -> 1 pc=2000 -> 10% overall discount -> Rs 1,800 (NOT catalog price 9,999!)
    const res = await saleService.processReturn(
      companyId,
      canalStoreId,
      {
        saleId: "sale-1",
        refundMethod: "CASH",
        reason: "Size / Fit Issue",
        items: [{ saleItemId: "si-1", quantity: 1, condition: "SELLABLE", isRestocked: true }],
      },
      cashierId,
      UserRole.CASHIER
    );

    expect(res.refundAmount).toBe(1800);
    expect(res.originalInvoiceNumber).toBe("INV-20261216-0001");
    expect(res.storeAddress).toBe("First Floor Canal Point, Lahore");
    expect(res.storeWhatsapp).toBe("03214040470");
    expect(res.cashierName).toBe("Canal Cashier");
    expect(res.registerReference).toBe("REG: 01");
    expect(stockUpsertSpy).toHaveBeenCalledTimes(1);
    expect(stockMoveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: "SALE_RETURN", quantity: 1 }),
      })
    );
    expect(cashOutUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: { cashOut: { increment: 1800 } } })
    );
    expect(accountUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId, accountNumber: "1010" },
        data: { balance: { decrement: 1800 } },
      })
    );
  });

  it("2. Does NOT add damaged/defective returns to sellable stock while still creating a DAMAGE stock movement record", async () => {
    const { stockUpsertSpy, stockMoveSpy, accountUpdateSpy } = buildReturnTx({});

    const res = await saleService.processReturn(
      companyId,
      canalStoreId,
      {
        saleId: "sale-1",
        refundMethod: "BANK_TRANSFER",
        reason: "Defective / Damaged Item",
        items: [{ saleItemId: "si-1", quantity: 1, condition: "DAMAGED", isRestocked: true }],
      },
      cashierId,
      UserRole.CASHIER
    );

    expect(res.refundAmount).toBe(1800);
    expect(stockUpsertSpy).not.toHaveBeenCalled();
    expect(stockMoveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "DAMAGE",
          referenceType: "SALES_RETURN_DAMAGED",
          quantity: 1,
        }),
      })
    );
    expect(accountUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId, accountNumber: "1020" },
        data: { balance: { decrement: 1800 } },
      })
    );
  });

  it("3. Enforces strict store-level isolation: Canal Point cashier cannot return an Azam Market invoice (403)", async () => {
    buildReturnTx({ storeId: azamStoreId, store: { id: azamStoreId, name: "Azam Market" } });

    await expect(
      saleService.processReturn(
        companyId,
        canalStoreId,
        {
          saleId: "sale-1",
          refundMethod: "CASH",
          reason: "Size / Fit Issue",
          items: [{ saleItemId: "si-1", quantity: 1 }],
        },
        cashierId,
        UserRole.CASHIER
      )
    ).rejects.toThrow(/another store\/branch/i);
  });

  it("4. Adjusts unpaid/partial invoice due balance FIRST before issuing eligible monetary refund", async () => {
    // Invoice total 3600, paid 2600, due 1000. Returning 1 pc = Rs 1800 -> dueReduction = 1000, cash payout = 800
    const { saleUpdateSpy, accountUpdateSpy } = buildReturnTx({
      customerId: "cust-1",
      customer: { id: "cust-1", name: "Ahmed", phone: "03001234567" },
      paidAmount: 2600,
      dueAmount: 1000,
    });

    const res = await saleService.processReturn(
      companyId,
      canalStoreId,
      {
        saleId: "sale-1",
        refundMethod: "CASH",
        reason: "Customer Changed Mind",
        items: [{ saleItemId: "si-1", quantity: 1, condition: "SELLABLE" }],
      },
      cashierId,
      UserRole.CASHIER
    );

    expect(res.refundAmount).toBe(1800);
    expect(res.dueReduction).toBe(1000);
    expect(res.monetaryRefund).toBe(800);
    expect(saleUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ dueAmount: 0 }) })
    );
    expect(accountUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId, accountNumber: "1010" },
        data: { balance: { decrement: 800 } },
      })
    );
  });
});

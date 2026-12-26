// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

import { apiClient } from "../../apiClient";
import { CashRegisterModal } from "./CashRegisterModal";

describe("CashRegisterModal — Total Cash Out Breakdown & Automatic Cash Expenses", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    (apiClient.get as any).mockImplementation(async (url: string) => {
      if (url === "/pos/register/active") {
        return {
          data: {
            success: true,
            data: {
              id: "sess-1",
              registerId: "reg-1",
              registerReference: "REG: 01",
              registerName: "Azam Counter 1",
              storeName: "Azam Market",
              cashierName: "Super Admin",
              openedAt: "2026-12-24T08:00:00.000Z",
              openingFloat: 2000,
              cashSalesTotal: 2000,
              cashCustomerPaymentsTotal: 0,
              cashRefundsTotal: 0,
              cashIn: 0,
              manualCashOut: 0,
              cashExpensesTotal: 500,
              totalCashOut: 500,
              cashOut: 500,
              cardSalesTotal: 0,
              bankSalesTotal: 0,
              splitCashTotal: 0,
              salesCount: 1,
              expectedCash: 3500,
              status: "OPEN",
            },
          },
        };
      }
      return { data: { success: true, data: null } };
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it("Displays Total Cash Out, Manual Cash Out, Cash Expenses (Automatic) in red and Expected Cash Rs 3,500.00", async () => {
    await act(async () => {
      root.render(
        React.createElement(CashRegisterModal, {
          isOpen: true,
          onClose: vi.fn(),
        })
      );
    });

    const text = container.textContent || "";
    expect(text).toContain("Cash Register & Shift Reconciliation");
    expect(text).toContain("Total Cash Out:");
    expect(text).toContain("Manual Cash Out:");
    expect(text).toContain("Cash Expenses (Automatic):");
    expect(text).toContain("Expected Cash in Drawer:");
    expect(text).toContain("3,500.00");
    expect(text).toContain("Record Cash In / Cash Out (Optional)");

    const dangerCells = Array.from(container.querySelectorAll("td.text-danger")).map((el) =>
      (el.textContent || "").trim()
    );
    expect(dangerCells.some((t) => t.includes("-Rs 500.00"))).toBe(true);
  });

  it("Calculates live Cash Variance (Matched / Excess / Shortage), hides shortage before entry, and requires reason + confirmation for non-zero variance", async () => {
    (apiClient.get as any).mockImplementation(async (url: string) => {
      if (url === "/pos/register/active") {
        return {
          data: {
            success: true,
            data: {
              id: "sess-500",
              registerId: "reg-1",
              registerReference: "REG: 01",
              registerName: "Azam Counter 1",
              storeName: "Azam Market",
              cashierName: "Cashier",
              openedAt: "2026-12-24T08:00:00.000Z",
              openingFloat: 500,
              cashSalesTotal: 0,
              cashCustomerPaymentsTotal: 0,
              cashRefundsTotal: 0,
              cashIn: 0,
              manualCashOut: 0,
              cashExpensesTotal: 0,
              totalCashOut: 0,
              cashOut: 0,
              cardSalesTotal: 0,
              bankSalesTotal: 0,
              splitCashTotal: 0,
              salesCount: 0,
              expectedCash: 500,
              status: "OPEN",
            },
          },
        };
      }
      return { data: { success: true, data: null } };
    });

    (apiClient.post as any).mockResolvedValue({ data: { success: true, data: {} } });

    const setInputValue = async (el: HTMLInputElement | HTMLTextAreaElement, val: string) => {
      const proto =
        el instanceof HTMLTextAreaElement
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      await act(async () => {
        setter?.call(el, val);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    await act(async () => {
      root.render(
        React.createElement(CashRegisterModal, {
          isOpen: true,
          onClose: vi.fn(),
        })
      );
    });

    const closingInput = container.querySelector("#actual-counted-closing-cash") as HTMLInputElement;
    const varianceInput = container.querySelector("#live-cash-variance") as HTMLInputElement;
    expect(closingInput).toBeTruthy();
    expect(varianceInput).toBeTruthy();
    expect(varianceInput.readOnly).toBe(true);

    // 1. Before entry: no shortage/excess shown
    expect(container.textContent).not.toContain("Cash Shortage Detected");
    expect(container.textContent).not.toContain("Cash Excess Detected");

    // 2. Expected 500, Actual 500 -> Matched (Green), notes optional
    await setInputValue(closingInput, "500");
    expect(container.textContent).toContain("Cash Matched");
    expect(container.textContent).toContain("Closing Notes (Optional)");
    expect(container.querySelector("#ack-cash-variance")).toBeNull();

    // 3. Expected 500, Actual 1000 -> +Rs 500.00 Excess (Orange)
    await setInputValue(closingInput, "1000");
    expect(varianceInput.value).toBe("+Rs 500.00");
    expect(container.textContent).toContain("Cash Excess Detected");
    expect(container.textContent).toContain("Closing Reason / Notes");

    // 4. Expected 500, Actual 300 -> -Rs 200.00 Shortage (Red)
    await setInputValue(closingInput, "300");
    expect(varianceInput.value).toBe("-Rs 200.00");
    expect(container.textContent).toContain("Cash Shortage Detected");

    // 5. Submit without reason -> BLOCKED
    const form = container.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(container.textContent).toContain("closing reason is required");

    // 6. Enter reason + check confirmation -> ALLOWED
    const notesEl = container.querySelector("#closing-notes-input") as HTMLTextAreaElement;
    await setInputValue(notesEl, "Counted Rs 200 short due to change error");
    const ackBox = container.querySelector("#ack-cash-variance") as HTMLInputElement;
    await act(async () => {
      ackBox.click();
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(apiClient.post).toHaveBeenCalledWith("/pos/register/close", {
      sessionId: "sess-500",
      closingCash: 300,
      closingNotes: "Counted Rs 200 short due to change error",
    });
  });
});

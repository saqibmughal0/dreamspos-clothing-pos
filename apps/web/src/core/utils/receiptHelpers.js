/**
 * Safe normalization helpers for ThermalReceiptModal.
 * Handles both POS checkout payloads (flat strings) and saved Sale API records
 * (nested Prisma objects for cashier, customer, and items).
 */

export function safeTrim(val) {
  return typeof val === "string" ? val.trim() : "";
}

export function getCashierName(data) {
  if (typeof data?.cashierName === "string" && data.cashierName.trim()) {
    return data.cashierName.trim();
  }
  if (typeof data?.cashier === "string" && data.cashier.trim()) {
    return data.cashier.trim();
  }
  if (data?.cashier && typeof data.cashier === "object") {
    if (typeof data.cashier.name === "string" && data.cashier.name.trim()) {
      return data.cashier.name.trim();
    }
    if (typeof data.cashier.email === "string" && data.cashier.email.trim()) {
      return data.cashier.email.trim();
    }
  }
  return "";
}

export function getCustomerDetails(data) {
  let name = "";
  let phone = safeTrim(data?.customerPhone);
  let address = safeTrim(data?.customerAddress);

  if (typeof data?.customerName === "string" && data.customerName.trim()) {
    name = data.customerName.trim();
  } else if (typeof data?.customer === "string" && data.customer.trim()) {
    name = data.customer.trim();
  } else if (data?.customer && typeof data.customer === "object") {
    if (typeof data.customer.name === "string" && data.customer.name.trim()) {
      name = data.customer.name.trim();
    }
    if (!phone && typeof data.customer.phone === "string") {
      phone = data.customer.phone.trim();
    }
    if (!address && typeof data.customer.address === "string") {
      address = data.customer.address.trim();
    }
  }

  return {
    name: name || "Walk-in Customer",
    phone,
    address,
  };
}

export function normalizeReceiptItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map((it) => {
    const qty = Number(it?.quantity || 0);
    const rate = Number(it?.unitPrice ?? it?.price ?? 0);
    const amount = Number(it?.totalPrice ?? it?.subtotal ?? rate * qty);
    const name =
      safeTrim(it?.name) ||
      safeTrim(it?.product?.name) ||
      safeTrim(it?.productName) ||
      "Item";
    const color = safeTrim(it?.color) || safeTrim(it?.variant?.color);
    const size = safeTrim(it?.size) || safeTrim(it?.variant?.size);
    return {
      name,
      color,
      size,
      quantity: qty,
      unitPrice: rate,
      totalPrice: amount,
    };
  });
}

export function normalizeReceiptTotals(data, payments) {
  const safePayments = Array.isArray(payments) ? payments : [];
  const totalTendered = safePayments.reduce(
    (sum, pm) => sum + Number(pm?.amount || 0),
    0
  );
  const subtotal = Number(data?.subtotal || 0);
  const discountAmount = Number(data?.discountAmount || 0);
  const taxAmount = Number(data?.taxAmount || 0);
  const shippingFee = Number(data?.shippingFee || 0);
  const netBill = Number(data?.totalAmount || 0);
  const paidAmount = Number(
    data?.paidAmount !== undefined && data?.paidAmount !== null
      ? data.paidAmount
      : totalTendered
  );
  const dueAmount = Math.max(
    0,
    Number(
      data?.dueAmount !== undefined && data?.dueAmount !== null
        ? data.dueAmount
        : Math.max(0, netBill - paidAmount)
    )
  );
  // Never display cash change when customer still owes money
  const changeDue =
    dueAmount > 0
      ? 0
      : Math.max(
          0,
          Number(
            data?.changeDue ??
              data?.changeAmount ??
              Math.max(0, totalTendered - netBill)
          )
        );

  const rawPaymentStatus = String(data?.paymentStatus || "").toUpperCase();
  const paymentStatusLabel =
    rawPaymentStatus === "PARTIAL" || (dueAmount > 0 && paidAmount > 0)
      ? "Partial"
      : rawPaymentStatus === "UNPAID" || (dueAmount > 0 && paidAmount <= 0)
        ? "Unpaid"
        : "Paid";

  return {
    subtotal,
    discountAmount,
    taxAmount,
    shippingFee,
    netBill,
    paidAmount,
    dueAmount,
    changeDue,
    paymentStatusLabel,
  };
}

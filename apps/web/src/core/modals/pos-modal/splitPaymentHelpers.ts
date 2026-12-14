export type SplitField = "CASH" | "CARD";

export function roundMoney(val: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function formatSplitFieldValue(val: number): string {
  const rounded = roundMoney(val);
  if (rounded === 0) return "0";
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

export function parseMoneyInput(raw: string): {
  valid: boolean;
  isEmpty: boolean;
  value: number;
} {
  const trimmed = String(raw ?? "").trim();
  if (trimmed === "") {
    return { valid: true, isEmpty: true, value: 0 };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { valid: false, isEmpty: false, value: NaN };
  }
  return { valid: true, isEmpty: false, value: roundMoney(parsed) };
}

export interface SplitCalcResult {
  cashInput: string;
  cardInput: string;
  cashValue: number;
  cardValue: number;
  lastEdited: SplitField;
}

export function createInitialSplitState(payable: number): SplitCalcResult {
  const safePayable = Math.max(0, roundMoney(payable));
  const halfCash = roundMoney(safePayable / 2);
  const remainingCard = roundMoney(safePayable - halfCash);
  return {
    cashInput: formatSplitFieldValue(halfCash),
    cardInput: formatSplitFieldValue(remainingCard),
    cashValue: halfCash,
    cardValue: remainingCard,
    lastEdited: "CASH",
  };
}

/**
 * Updates Cash Portion from user input and immediately calculates Card Portion = Payable - Cash.
 */
export function computeSplitFromCash(payable: number, rawCash: string): SplitCalcResult {
  const safePayable = Math.max(0, roundMoney(payable));
  const parsed = parseMoneyInput(rawCash);

  if (!parsed.valid) {
    return {
      cashInput: rawCash,
      cardInput: "0",
      cashValue: NaN,
      cardValue: 0,
      lastEdited: "CASH",
    };
  }

  if (parsed.value < 0) {
    return {
      cashInput: rawCash,
      cardInput: formatSplitFieldValue(safePayable),
      cashValue: parsed.value,
      cardValue: safePayable,
      lastEdited: "CASH",
    };
  }

  if (parsed.value > safePayable) {
    return {
      cashInput: rawCash,
      cardInput: "0",
      cashValue: parsed.value,
      cardValue: 0,
      lastEdited: "CASH",
    };
  }

  const card = roundMoney(safePayable - parsed.value);
  return {
    cashInput: rawCash,
    cardInput: formatSplitFieldValue(card),
    cashValue: parsed.value,
    cardValue: card,
    lastEdited: "CASH",
  };
}

/**
 * Updates Card Portion from user input and immediately calculates Cash Portion = Payable - Card.
 */
export function computeSplitFromCard(payable: number, rawCard: string): SplitCalcResult {
  const safePayable = Math.max(0, roundMoney(payable));
  const parsed = parseMoneyInput(rawCard);

  if (!parsed.valid) {
    return {
      cashInput: "0",
      cardInput: rawCard,
      cashValue: 0,
      cardValue: NaN,
      lastEdited: "CARD",
    };
  }

  if (parsed.value < 0) {
    return {
      cashInput: formatSplitFieldValue(safePayable),
      cardInput: rawCard,
      cashValue: safePayable,
      cardValue: parsed.value,
      lastEdited: "CARD",
    };
  }

  if (parsed.value > safePayable) {
    return {
      cashInput: "0",
      cardInput: rawCard,
      cashValue: 0,
      cardValue: parsed.value,
      lastEdited: "CARD",
    };
  }

  const cash = roundMoney(safePayable - parsed.value);
  return {
    cashInput: formatSplitFieldValue(cash),
    cardInput: rawCard,
    cashValue: cash,
    cardValue: parsed.value,
    lastEdited: "CARD",
  };
}

/**
 * Recalculates the opposite split portion when the actual payable amount changes
 * (e.g., customer advance applied or cart/discount/tax updated), using lastEdited as source.
 */
export function recalculateSplitForPayable(
  payable: number,
  lastEdited: SplitField,
  cashInput: string,
  cardInput: string
): SplitCalcResult {
  return lastEdited === "CARD"
    ? computeSplitFromCard(payable, cardInput)
    : computeSplitFromCash(payable, cashInput);
}

export function validateSplitAllocation(params: {
  payable: number;
  cashInput: string;
  cardInput: string;
  currencySymbol?: string;
}): { valid: boolean; error: string; cashValue: number; cardValue: number } {
  const symbol = params.currencySymbol || "Rs";
  const safePayable = Math.max(0, roundMoney(params.payable));
  const cashParsed = parseMoneyInput(params.cashInput);
  const cardParsed = parseMoneyInput(params.cardInput);

  if (!cashParsed.valid || !cardParsed.valid) {
    return {
      valid: false,
      error: "Enter valid numeric amounts for Cash and Card portions.",
      cashValue: 0,
      cardValue: 0,
    };
  }

  if (cashParsed.value < 0 || cardParsed.value < 0) {
    return {
      valid: false,
      error: "Split payment amounts cannot be negative.",
      cashValue: cashParsed.value,
      cardValue: cardParsed.value,
    };
  }

  if (cashParsed.value > safePayable) {
    return {
      valid: false,
      error: `Cash portion cannot exceed the payable amount (${symbol} ${safePayable.toFixed(2)}).`,
      cashValue: cashParsed.value,
      cardValue: cardParsed.value,
    };
  }

  if (cardParsed.value > safePayable) {
    return {
      valid: false,
      error: `Card portion cannot exceed the payable amount (${symbol} ${safePayable.toFixed(2)}).`,
      cashValue: cashParsed.value,
      cardValue: cardParsed.value,
    };
  }

  const combined = roundMoney(cashParsed.value + cardParsed.value);
  if (Math.abs(combined - safePayable) >= 0.005) {
    return {
      valid: false,
      error: `Cash + Card (${symbol} ${combined.toFixed(2)}) must equal the payable amount (${symbol} ${safePayable.toFixed(2)}).`,
      cashValue: cashParsed.value,
      cardValue: cardParsed.value,
    };
  }

  return {
    valid: true,
    error: "",
    cashValue: cashParsed.value,
    cardValue: cardParsed.value,
  };
}

export type PendingActionType =
  | 'PAYMENT_CASH_COD'
  | 'PAYMENT_CASH_DELIVERY'
  | 'PAYMENT_CASH_SERVICE'
  | 'PAYMENT_CLICK_COD'
  | 'PAYMENT_CLICK_DELIVERY'
  | 'PAYMENT_CLICK_SERVICE'
  | 'EXPENSE_BRANCH_CASH'
  | 'EXPENSE_PERSONAL'
  | 'TRANSFER_TO_MAIN'
  | 'DAILY_CLOSING_SUBMIT'
  | 'CASH_OPENING_BALANCE'
  | 'CASH_MANUAL_INFLOW'
  | 'CLICK_RECONCILE'
  | 'CLICK_RECEIPT_UPLOAD'
  | 'EXPENSE_RECEIPT_UPLOAD'
  | 'DEBT_CREATE'
  | 'DEBT_PAY_INSTALLMENT'
  | 'ADMIN_ADD_EMPLOYEE'
  | 'ADMIN_ADD_ADMIN'
  | 'CUSTOMER_SEARCH_PHONE'
  | 'CUSTOMER_CREATE'
  | 'CUSTOMER_QR_SCAN'
  | 'PARCEL_SEARCH_TRACKING'
  | 'PARCEL_CREATE'
  | 'CLICK_TAXI_CASH_OUT'
  | 'AI_DIRECTOR_QUESTION';

export interface PendingStep {
  action: PendingActionType;
  cashAccountId?: string;
  toAccountId?: string;
  paymentId?: string;
  expenseId?: string;
  expenseCategory?: string;
  parcelCode?: string;
  debtId?: string;
  createdAt: number;
}

const pendingMap = new Map<number, PendingStep>();
const TTL_MS = 10 * 60 * 1000;

export function setPendingStep(telegramId: number, step: Omit<PendingStep, 'createdAt'>): void {
  pendingMap.set(telegramId, { ...step, createdAt: Date.now() });
}

export function getPendingStep(telegramId: number): PendingStep | null {
  const item = pendingMap.get(telegramId);
  if (!item) return null;
  if (Date.now() - item.createdAt > TTL_MS) {
    pendingMap.delete(telegramId);
    return null;
  }
  return item;
}

export function clearPendingStep(telegramId: number): void {
  pendingMap.delete(telegramId);
}

import { Money, MoneyInput, ZERO, toDecimal } from '../calculations/money';

export interface ClickTxItem {
  amount: MoneyInput;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'REFUNDED';
  isReconciled: boolean;
}

export interface ClickReconciliationSummary {
  totalReceived: Money;
  totalRefunded: Money;
  netClickRevenue: Money;
  confirmedTotal: Money;
  pendingTotal: Money;
  unreconciledCount: number;
  discrepancyAmount: Money;
}

export function summarizeClickTransactions(
  transactions: readonly ClickTxItem[],
  bankStatementTotal?: MoneyInput
): ClickReconciliationSummary {
  let totalReceived = ZERO;
  let totalRefunded = ZERO;
  let confirmedTotal = ZERO;
  let pendingTotal = ZERO;
  let unreconciledCount = 0;

  for (const tx of transactions) {
    if (tx.status === 'CANCELLED') continue;
    const amt = toDecimal(tx.amount);

    if (tx.status === 'REFUNDED') {
      totalRefunded = totalRefunded.plus(amt);
      continue;
    }

    totalReceived = totalReceived.plus(amt);

    if (tx.status === 'CONFIRMED') {
      confirmedTotal = confirmedTotal.plus(amt);
    } else if (tx.status === 'PENDING') {
      pendingTotal = pendingTotal.plus(amt);
    }

    if (!tx.isReconciled) {
      unreconciledCount += 1;
    }
  }

  const netClickRevenue = totalReceived.minus(totalRefunded);
  const discrepancyAmount =
    bankStatementTotal !== undefined
      ? toDecimal(bankStatementTotal).minus(netClickRevenue)
      : ZERO;

  return {
    totalReceived,
    totalRefunded,
    netClickRevenue,
    confirmedTotal,
    pendingTotal,
    unreconciledCount,
    discrepancyAmount,
  };
}

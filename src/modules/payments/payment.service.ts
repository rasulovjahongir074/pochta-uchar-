import {
  ClickStatus,
  PaymentCategory,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { AuthUser } from '../../types/bot';
import {
  MoneyInput,
  ZERO,
  assertPositiveAmount,
  toDecimal,
} from '../../accounting/calculations/money';
import {
  RevenueBreakdown,
  calculateRevenueBreakdown,
} from '../../accounting/calculations/cash-balance';
import {
  ClickReconciliationSummary,
  summarizeClickTransactions,
} from '../../accounting/reconciliation/click-reconciliation';

export interface PaymentDTO {
  id: string;
  branchId: string;
  parcelId: string | null;
  customerId: string | null;
  receivedById: string;
  amount: Prisma.Decimal;
  currency: string;
  method: PaymentMethod;
  category: PaymentCategory;
  status: PaymentStatus;
  idempotencyKey: string | null;
  note: string | null;
  paidAt: Date;
}

export interface PaymentRefundDTO {
  id: string;
  branchId: string;
  paymentId: string;
  processedById: string;
  amount: Prisma.Decimal;
  method: PaymentMethod;
  reason: string;
  status: PaymentStatus;
  idempotencyKey: string | null;
  refundedAt: Date;
}

export interface ClickTransactionDTO {
  id: string;
  branchId: string;
  companyAccountId: string;
  paymentId: string | null;
  externalTransId: string | null;
  amount: Prisma.Decimal;
  status: ClickStatus;
  isReconciled: boolean;
  reconciledAt: Date | null;
  receiptFileId?: string | null;
  note: string | null;
  occurredAt: Date;
}

export interface PaymentRepository {
  findById(paymentId: string): Promise<PaymentDTO | null>;
  findByIdempotencyKey(idempotencyKey: string): Promise<PaymentDTO | null>;
  findRefundByIdempotencyKey(idempotencyKey: string): Promise<PaymentRefundDTO | null>;
  sumRefundsForPayment(paymentId: string): Promise<Prisma.Decimal>;
  ensureEmployeeCashAccountId(user: AuthUser): Promise<string>;
  getDefaultCompanyAccountId(branchId: string): Promise<string>;
  createCashPayment(input: {
    branchId: string;
    receivedById: string;
    cashAccountId: string;
    parcelId?: string | null;
    customerId?: string | null;
    amount: Prisma.Decimal;
    category: PaymentCategory;
    idempotencyKey?: string;
    note?: string;
  }): Promise<PaymentDTO>;
  createClickPayment(input: {
    branchId: string;
    receivedById: string;
    companyAccountId: string;
    parcelId?: string | null;
    customerId?: string | null;
    amount: Prisma.Decimal;
    category: PaymentCategory;
    externalTransId?: string;
    idempotencyKey?: string;
    note?: string;
  }): Promise<PaymentDTO>;
  createRefund(input: {
    branchId: string;
    paymentId: string;
    processedById: string;
    cashAccountId?: string;
    amount: Prisma.Decimal;
    method: PaymentMethod;
    reason: string;
    newPaymentStatus: PaymentStatus;
    idempotencyKey?: string;
  }): Promise<PaymentRefundDTO>;
  listBranchPayments(
    branchId: string,
    range?: { from?: Date; to?: Date }
  ): Promise<PaymentDTO[]>;
  listClickTransactions(
    branchId: string,
    range?: { from?: Date; to?: Date }
  ): Promise<ClickTransactionDTO[]>;
  reconcileClickTransaction(
    clickTxId: string,
    status: ClickStatus,
    note?: string
  ): Promise<ClickTransactionDTO>;
  attachClickReceipt?(paymentId: string, receiptFileId: string): Promise<ClickTransactionDTO>;
  listClickWithoutReceipt?(branchId: string): Promise<ClickTransactionDTO[]>;
}

export class PaymentService {
  constructor(private readonly repo: PaymentRepository) {}

  async recordPayment(
    actor: AuthUser,
    input: {
      amount: MoneyInput;
      method: PaymentMethod;
      category: PaymentCategory;
      parcelId?: string | null;
      customerId?: string | null;
      externalTransId?: string;
      idempotencyKey?: string;
      note?: string;
    }
  ): Promise<PaymentDTO> {
    const amount = assertPositiveAmount(input.amount, 'To‘lov summasi');

    if (input.idempotencyKey) {
      const existing = await this.repo.findByIdempotencyKey(input.idempotencyKey);
      if (existing) {
        return existing;
      }
    }

    if (input.method === 'CASH') {
      const cashAccountId = await this.repo.ensureEmployeeCashAccountId(actor);
      return this.repo.createCashPayment({
        branchId: actor.branchId,
        receivedById: actor.id,
        cashAccountId,
        parcelId: input.parcelId ?? null,
        customerId: input.customerId ?? null,
        amount,
        category: input.category,
        idempotencyKey: input.idempotencyKey,
        note: input.note?.trim(),
      });
    }

    const companyAccountId = await this.repo.getDefaultCompanyAccountId(actor.branchId);
    return this.repo.createClickPayment({
      branchId: actor.branchId,
      receivedById: actor.id,
      companyAccountId,
      parcelId: input.parcelId ?? null,
      customerId: input.customerId ?? null,
      amount,
      category: input.category,
      externalTransId: input.externalTransId?.trim(),
      idempotencyKey: input.idempotencyKey,
      note: input.note?.trim(),
    });
  }

  async refundPayment(
    actor: AuthUser,
    input: {
      paymentId: string;
      amount: MoneyInput;
      reason: string;
      idempotencyKey?: string;
    }
  ): Promise<PaymentRefundDTO> {
    const amount = assertPositiveAmount(input.amount, 'Qaytarish summasi');
    const reason = input.reason.trim();
    if (!reason) {
      throw new Error('INVALID_INPUT: Qaytarish sababi kiritilishi shart.');
    }

    if (input.idempotencyKey) {
      const existing = await this.repo.findRefundByIdempotencyKey(input.idempotencyKey);
      if (existing) {
        return existing;
      }
    }

    const payment = await this.repo.findById(input.paymentId);
    if (!payment || payment.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: To‘lov topilmadi.');
    }
    if (payment.status === 'CANCELLED' || payment.status === 'REFUNDED') {
      throw new Error('INVALID_OPERATION: Ushbu to‘lov allaqachon bekor qilingan yoki qaytarilgan.');
    }

    const alreadyRefunded = await this.repo.sumRefundsForPayment(payment.id);
    const remaining = toDecimal(payment.amount).minus(alreadyRefunded);

    if (amount.gt(remaining)) {
      throw new Error(
        `INVALID_AMOUNT: Qaytarish summasi qoldiq summadan (${remaining.toFixed(2)}) oshmasligi kerak.`
      );
    }

    const newStatus: PaymentStatus = amount.eq(remaining)
      ? 'REFUNDED'
      : 'PARTIALLY_REFUNDED';

    let cashAccountId: string | undefined;
    if (payment.method === 'CASH') {
      cashAccountId = await this.repo.ensureEmployeeCashAccountId(actor);
    }

    return this.repo.createRefund({
      branchId: actor.branchId,
      paymentId: payment.id,
      processedById: actor.id,
      cashAccountId,
      amount,
      method: payment.method,
      reason,
      newPaymentStatus: newStatus,
      idempotencyKey: input.idempotencyKey,
    });
  }

  async getRevenueBreakdown(
    actor: AuthUser,
    range?: { from?: Date; to?: Date }
  ): Promise<RevenueBreakdown> {
    const payments = await this.repo.listBranchPayments(actor.branchId, range);
    const filtered =
      actor.role === 'ADMIN'
        ? payments
        : payments.filter((p) => p.receivedById === actor.id);

    return calculateRevenueBreakdown(filtered);
  }

  async getClickSummary(
    actor: AuthUser,
    range?: { from?: Date; to?: Date },
    bankStatementTotal?: MoneyInput
  ): Promise<ClickReconciliationSummary> {
    const txs = await this.repo.listClickTransactions(actor.branchId, range);
    return summarizeClickTransactions(txs, bankStatementTotal);
  }

  async reconcileClickTransaction(
    actor: AuthUser,
    clickTxId: string,
    status: ClickStatus = 'CONFIRMED',
    note?: string
  ): Promise<ClickTransactionDTO> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Click operatsiyalarini faqat administrator tasdiqlay oladi.');
    }
    return this.repo.reconcileClickTransaction(clickTxId, status, note);
  }

  async attachClickReceipt(
    actor: AuthUser,
    paymentId: string,
    receiptFileId: string
  ): Promise<ClickTransactionDTO> {
    const cleanFileId = receiptFileId.trim();
    if (!cleanFileId) {
      throw new Error('INVALID_INPUT: Click cheki rasmi bo‘sh bo‘lishi mumkin emas.');
    }
    const payment = await this.repo.findById(paymentId);
    if (!payment || payment.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Click to‘lovi topilmadi.');
    }
    if (payment.method !== 'CLICK') {
      throw new Error('INVALID_OPERATION: Bu to‘lov Click orqali emas.');
    }
    if (!this.repo.attachClickReceipt) {
      throw new Error('NOT_IMPLEMENTED: attachClickReceipt qo‘llab-quvvatlanmaydi.');
    }
    return this.repo.attachClickReceipt(paymentId, cleanFileId);
  }

  async listClickWithoutReceipt(actor: AuthUser): Promise<ClickTransactionDTO[]> {
    if (!this.repo.listClickWithoutReceipt) {
      return [];
    }
    return this.repo.listClickWithoutReceipt(actor.branchId);
  }

  async listClickWithReceipt(
    actor: AuthUser,
    range?: { from?: Date; to?: Date }
  ): Promise<ClickTransactionDTO[]> {
    const txs = await this.repo.listClickTransactions(actor.branchId, range);
    return txs.filter((tx) => Boolean(tx.receiptFileId) && tx.status !== 'CANCELLED');
  }
}

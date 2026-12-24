import {
  CashAccountType,
  ClickStatus,
  PaymentCategory,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { AuthUser } from '../../types/bot';
import { ZERO } from '../../accounting/calculations/money';
import {
  ClickTransactionDTO,
  PaymentDTO,
  PaymentRefundDTO,
  PaymentRepository,
} from './payment.service';

export class PrismaPaymentRepository implements PaymentRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(paymentId: string): Promise<PaymentDTO | null> {
    return this.prisma.payment.findUnique({ where: { id: paymentId } });
  }

  async findByIdempotencyKey(idempotencyKey: string): Promise<PaymentDTO | null> {
    return this.prisma.payment.findUnique({ where: { idempotencyKey } });
  }

  async findRefundByIdempotencyKey(idempotencyKey: string): Promise<PaymentRefundDTO | null> {
    return this.prisma.paymentRefund.findUnique({ where: { idempotencyKey } });
  }

  async sumRefundsForPayment(paymentId: string): Promise<Prisma.Decimal> {
    const agg = await this.prisma.paymentRefund.aggregate({
      where: { paymentId },
      _sum: { amount: true },
    });
    return agg._sum.amount ?? ZERO;
  }

  async ensureEmployeeCashAccountId(user: AuthUser): Promise<string> {
    const existing = await this.prisma.cashAccount.findUnique({
      where: { ownerId: user.id },
    });
    if (existing) {
      return existing.id;
    }

    const created = await this.prisma.cashAccount.create({
      data: {
        branchId: user.branchId,
        ownerId: user.id,
        name: `${user.fullName} kassasi`,
        type: CashAccountType.EMPLOYEE_CASH,
      },
    });
    return created.id;
  }

  async getDefaultCompanyAccountId(branchId: string): Promise<string> {
    const existing = await this.prisma.companyAccount.findFirst({
      where: { branchId, provider: 'CLICK', isActive: true },
    });
    if (existing) {
      return existing.id;
    }

    const created = await this.prisma.companyAccount.create({
      data: {
        branchId,
        name: 'Click Kompaniya Hisobi',
        provider: 'CLICK',
      },
    });
    return created.id;
  }

  async createCashPayment(input: {
    branchId: string;
    receivedById: string;
    cashAccountId: string;
    parcelId?: string | null;
    customerId?: string | null;
    amount: Prisma.Decimal;
    category: PaymentCategory;
    idempotencyKey?: string;
    note?: string;
  }): Promise<PaymentDTO> {
    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          branchId: input.branchId,
          receivedById: input.receivedById,
          parcelId: input.parcelId ?? null,
          customerId: input.customerId ?? null,
          amount: input.amount,
          method: PaymentMethod.CASH,
          category: input.category,
          status: PaymentStatus.CONFIRMED,
          idempotencyKey: input.idempotencyKey ?? null,
          note: input.note ?? null,
        },
      });

      await tx.cashTransaction.create({
        data: {
          branchId: input.branchId,
          cashAccountId: input.cashAccountId,
          createdById: input.receivedById,
          type: 'PARCEL_PAYMENT',
          source: input.category,
          amount: input.amount,
          paymentId: payment.id,
          idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}:CASH` : null,
          note: input.note ?? `Naqd to‘lov (${input.category})`,
        },
      });

      return payment;
    });
  }

  async createClickPayment(input: {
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
  }): Promise<PaymentDTO> {
    return this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          branchId: input.branchId,
          receivedById: input.receivedById,
          parcelId: input.parcelId ?? null,
          customerId: input.customerId ?? null,
          amount: input.amount,
          method: PaymentMethod.CLICK,
          category: input.category,
          status: PaymentStatus.CONFIRMED,
          idempotencyKey: input.idempotencyKey ?? null,
          note: input.note ?? null,
        },
      });

      await tx.clickTransaction.create({
        data: {
          branchId: input.branchId,
          companyAccountId: input.companyAccountId,
          paymentId: payment.id,
          externalTransId: input.externalTransId ?? null,
          amount: input.amount,
          status: ClickStatus.PENDING,
          isReconciled: false,
          note: input.note ?? null,
        },
      });

      return payment;
    });
  }

  async createRefund(input: {
    branchId: string;
    paymentId: string;
    processedById: string;
    cashAccountId?: string;
    amount: Prisma.Decimal;
    method: PaymentMethod;
    reason: string;
    newPaymentStatus: PaymentStatus;
    idempotencyKey?: string;
  }): Promise<PaymentRefundDTO> {
    return this.prisma.$transaction(async (tx) => {
      const refund = await tx.paymentRefund.create({
        data: {
          branchId: input.branchId,
          paymentId: input.paymentId,
          processedById: input.processedById,
          amount: input.amount,
          method: input.method,
          reason: input.reason,
          status: PaymentStatus.CONFIRMED,
          idempotencyKey: input.idempotencyKey ?? null,
        },
      });

      await tx.payment.update({
        where: { id: input.paymentId },
        data: { status: input.newPaymentStatus },
      });

      if (input.method === PaymentMethod.CASH && input.cashAccountId) {
        await tx.cashTransaction.create({
          data: {
            branchId: input.branchId,
            cashAccountId: input.cashAccountId,
            createdById: input.processedById,
            type: 'REFUND_OUTFLOW',
            source: 'PAYMENT_REFUND',
            amount: input.amount,
            refundId: refund.id,
            idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}:REFUND` : null,
            note: `Qaytarish: ${input.reason}`,
          },
        });
      } else if (input.method === PaymentMethod.CLICK) {
        await tx.clickTransaction.updateMany({
          where: { paymentId: input.paymentId },
          data: { status: ClickStatus.REFUNDED },
        });
      }

      return refund;
    });
  }

  async listBranchPayments(
    branchId: string,
    range?: { from?: Date; to?: Date }
  ): Promise<PaymentDTO[]> {
    return this.prisma.payment.findMany({
      where: {
        branchId,
        ...(range?.from || range?.to
          ? {
              paidAt: {
                ...(range.from ? { gte: range.from } : {}),
                ...(range.to ? { lte: range.to } : {}),
              },
            }
          : {}),
      },
      orderBy: { paidAt: 'desc' },
    });
  }

  async listClickTransactions(
    branchId: string,
    range?: { from?: Date; to?: Date }
  ): Promise<ClickTransactionDTO[]> {
    return this.prisma.clickTransaction.findMany({
      where: {
        branchId,
        ...(range?.from || range?.to
          ? {
              occurredAt: {
                ...(range.from ? { gte: range.from } : {}),
                ...(range.to ? { lte: range.to } : {}),
              },
            }
          : {}),
      },
      orderBy: { occurredAt: 'desc' },
    });
  }

  async reconcileClickTransaction(
    clickTxId: string,
    status: ClickStatus,
    note?: string
  ): Promise<ClickTransactionDTO> {
    return this.prisma.clickTransaction.update({
      where: { id: clickTxId },
      data: {
        status,
        isReconciled: status === ClickStatus.CONFIRMED,
        reconciledAt: status === ClickStatus.CONFIRMED ? new Date() : null,
        ...(note ? { note } : {}),
      },
    });
  }

  async attachClickReceipt(
    paymentId: string,
    receiptFileId: string
  ): Promise<ClickTransactionDTO> {
    return this.prisma.clickTransaction.update({
      where: { paymentId },
      data: { receiptFileId },
    });
  }

  async listClickWithoutReceipt(branchId: string): Promise<ClickTransactionDTO[]> {
    return this.prisma.clickTransaction.findMany({
      where: {
        branchId,
        receiptFileId: null,
        status: { not: ClickStatus.CANCELLED },
      },
      orderBy: { occurredAt: 'desc' },
      take: 15,
    });
  }
}

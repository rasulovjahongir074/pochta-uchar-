import { CashAccountType, CashTransactionType, Prisma, PrismaClient } from '@prisma/client';
import {
  CashAccountDTO,
  CashRepository,
  CashTransactionDTO,
  CashTransferDTO,
} from './cash.service';

export class PrismaCashRepository implements CashRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findAccountById(accountId: string): Promise<CashAccountDTO | null> {
    return this.prisma.cashAccount.findUnique({ where: { id: accountId } });
  }

  async findAccountByOwnerId(ownerId: string): Promise<CashAccountDTO | null> {
    return this.prisma.cashAccount.findUnique({ where: { ownerId } });
  }

  async findBranchMainAccount(branchId: string): Promise<CashAccountDTO | null> {
    return this.prisma.cashAccount.findFirst({
      where: { branchId, type: CashAccountType.BRANCH_MAIN_CASH, isActive: true },
    });
  }

  async listBranchAccounts(branchId: string): Promise<CashAccountDTO[]> {
    return this.prisma.cashAccount.findMany({
      where: { branchId, isActive: true },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
  }

  async createAccount(input: {
    branchId: string;
    ownerId?: string | null;
    name: string;
    type: CashAccountType;
  }): Promise<CashAccountDTO> {
    return this.prisma.cashAccount.create({
      data: {
        branchId: input.branchId,
        ownerId: input.ownerId ?? null,
        name: input.name,
        type: input.type,
      },
    });
  }

  async findTransactionByIdempotencyKey(
    idempotencyKey: string
  ): Promise<CashTransactionDTO | null> {
    return this.prisma.cashTransaction.findUnique({ where: { idempotencyKey } });
  }

  async createTransaction(input: {
    branchId: string;
    cashAccountId: string;
    createdById: string;
    type: CashTransactionType;
    source: string;
    amount: Prisma.Decimal;
    idempotencyKey?: string;
    note?: string;
    occurredAt?: Date;
  }): Promise<CashTransactionDTO> {
    return this.prisma.cashTransaction.create({
      data: {
        branchId: input.branchId,
        cashAccountId: input.cashAccountId,
        createdById: input.createdById,
        type: input.type,
        source: input.source,
        amount: input.amount,
        idempotencyKey: input.idempotencyKey ?? null,
        note: input.note ?? null,
        occurredAt: input.occurredAt ?? new Date(),
      },
    });
  }

  async findTransferByRef(transferRef: string): Promise<CashTransferDTO | null> {
    return this.prisma.cashTransfer.findUnique({ where: { transferRef } });
  }

  async executeTransfer(input: {
    transferRef: string;
    branchId: string;
    fromAccountId: string;
    toAccountId: string;
    initiatedById: string;
    amount: Prisma.Decimal;
    note?: string;
  }): Promise<CashTransferDTO> {
    return this.prisma.$transaction(async (tx) => {
      const transfer = await tx.cashTransfer.create({
        data: {
          transferRef: input.transferRef,
          branchId: input.branchId,
          fromAccountId: input.fromAccountId,
          toAccountId: input.toAccountId,
          initiatedById: input.initiatedById,
          amount: input.amount,
          status: 'COMPLETED',
          note: input.note ?? null,
        },
      });

      await tx.cashTransaction.create({
        data: {
          branchId: input.branchId,
          cashAccountId: input.fromAccountId,
          createdById: input.initiatedById,
          type: 'TRANSFER_OUT',
          source: 'CASH_TRANSFER',
          amount: input.amount,
          transferId: transfer.id,
          idempotencyKey: `${input.transferRef}:OUT`,
          note: input.note ?? `O‘tkazma (${input.transferRef})`,
        },
      });

      await tx.cashTransaction.create({
        data: {
          branchId: input.branchId,
          cashAccountId: input.toAccountId,
          createdById: input.initiatedById,
          type: 'TRANSFER_IN',
          source: 'CASH_TRANSFER',
          amount: input.amount,
          transferId: transfer.id,
          idempotencyKey: `${input.transferRef}:IN`,
          note: input.note ?? `O‘tkazma (${input.transferRef})`,
        },
      });

      return transfer;
    });
  }

  async listConfirmedTransactions(
    cashAccountId: string,
    range?: { from?: Date; to?: Date }
  ): Promise<CashTransactionDTO[]> {
    return this.prisma.cashTransaction.findMany({
      where: {
        cashAccountId,
        status: 'CONFIRMED',
        ...(range?.from || range?.to
          ? {
              occurredAt: {
                ...(range.from ? { gte: range.from } : {}),
                ...(range.to ? { lte: range.to } : {}),
              },
            }
          : {}),
      },
      orderBy: { occurredAt: 'asc' },
    });
  }
}

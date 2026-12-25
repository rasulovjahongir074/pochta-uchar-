import { CashAccountType, CashTransactionType, Prisma } from '@prisma/client';
import { AuthUser } from '../../types/bot';
import {
  CashBalanceResult,
  calculateExpectedCashBalance,
} from '../../accounting/calculations/cash-balance';
import {
  MoneyInput,
  ZERO,
  assertPositiveAmount,
  toDecimal,
} from '../../accounting/calculations/money';
import { randomUUID } from 'node:crypto';

export interface CashAccountDTO {
  id: string;
  branchId: string;
  ownerId: string | null;
  name: string;
  type: CashAccountType;
  currency: string;
  isActive: boolean;
}

export interface CashTransactionDTO {
  id: string;
  branchId: string;
  cashAccountId: string;
  createdById: string;
  type: CashTransactionType;
  source: string;
  amount: Prisma.Decimal;
  status: 'PENDING' | 'CONFIRMED' | 'REVERSED';
  transferId: string | null;
  idempotencyKey: string | null;
  note: string | null;
  occurredAt: Date;
}

export interface CashTransferDTO {
  id: string;
  transferRef: string;
  branchId: string;
  fromAccountId: string;
  toAccountId: string;
  initiatedById: string;
  amount: Prisma.Decimal;
  note: string | null;
  transferredAt: Date;
}

export interface CashRepository {
  findAccountById(accountId: string): Promise<CashAccountDTO | null>;
  findAccountByOwnerId(ownerId: string): Promise<CashAccountDTO | null>;
  findBranchMainAccount(branchId: string): Promise<CashAccountDTO | null>;
  listBranchAccounts(branchId: string): Promise<CashAccountDTO[]>;
  createAccount(input: {
    branchId: string;
    ownerId?: string | null;
    name: string;
    type: CashAccountType;
  }): Promise<CashAccountDTO>;
  findTransactionByIdempotencyKey(idempotencyKey: string): Promise<CashTransactionDTO | null>;
  createTransaction(input: {
    branchId: string;
    cashAccountId: string;
    createdById: string;
    type: CashTransactionType;
    source: string;
    amount: Prisma.Decimal;
    idempotencyKey?: string;
    note?: string;
    occurredAt?: Date;
  }): Promise<CashTransactionDTO>;
  findTransferByRef(transferRef: string): Promise<CashTransferDTO | null>;
  executeTransfer(input: {
    transferRef: string;
    branchId: string;
    fromAccountId: string;
    toAccountId: string;
    initiatedById: string;
    amount: Prisma.Decimal;
    note?: string;
  }): Promise<CashTransferDTO>;
  listConfirmedTransactions(
    cashAccountId: string,
    range?: { from?: Date; to?: Date }
  ): Promise<CashTransactionDTO[]>;
}

export class CashService {
  private readonly employeeAccountCache = new Map<string, CashAccountDTO>();

  constructor(private readonly repo: CashRepository) {}

  async getOrCreateEmployeeCashAccount(user: AuthUser): Promise<CashAccountDTO> {
    const cached = this.employeeAccountCache.get(user.id);
    if (cached) {
      return cached;
    }

    const existing = await this.repo.findAccountByOwnerId(user.id);
    if (existing) {
      this.employeeAccountCache.set(user.id, existing);
      return existing;
    }

    const created = await this.repo.createAccount({
      branchId: user.branchId,
      ownerId: user.id,
      name: `${user.fullName} kassasi`,
      type: 'EMPLOYEE_CASH',
    });
    this.employeeAccountCache.set(user.id, created);
    return created;
  }

  async getBranchMainCashAccount(branchId: string): Promise<CashAccountDTO> {
    const main = await this.repo.findBranchMainAccount(branchId);
    if (!main) {
      throw new Error('NOT_FOUND: Filial umumiy kassasi topilmadi.');
    }
    return main;
  }

  async listAccessibleAccounts(actor: AuthUser): Promise<CashAccountDTO[]> {
    if (actor.role === 'ADMIN') {
      return this.repo.listBranchAccounts(actor.branchId);
    }
    const own = await this.getOrCreateEmployeeCashAccount(actor);
    return [own];
  }

  async getAccountBalanceSummary(
    actor: AuthUser,
    cashAccountId: string,
    range?: { from?: Date; to?: Date }
  ): Promise<{ account: CashAccountDTO; balance: CashBalanceResult }> {
    const account = await this.repo.findAccountById(cashAccountId);
    if (!account || account.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Kassa topilmadi.');
    }

    if (actor.role !== 'ADMIN' && account.ownerId !== actor.id) {
      throw new Error('FORBIDDEN: Siz faqat o‘z kassangizni ko‘rishingiz mumkin.');
    }

    const txs = await this.repo.listConfirmedTransactions(cashAccountId, range);

    let openingBalance = ZERO;
    let cashRevenue = ZERO;
    let cashInflows = ZERO;
    let transfersIn = ZERO;
    let cashExpenses = ZERO;
    let refundsOut = ZERO;
    let transfersOut = ZERO;
    let corrections = ZERO;

    for (const tx of txs) {
      const amt = toDecimal(tx.amount);
      switch (tx.type) {
        case 'OPENING_BALANCE':
          openingBalance = openingBalance.plus(amt);
          break;
        case 'PARCEL_PAYMENT':
          cashRevenue = cashRevenue.plus(amt);
          break;
        case 'CASH_INFLOW':
          cashInflows = cashInflows.plus(amt);
          break;
        case 'TRANSFER_IN':
          transfersIn = transfersIn.plus(amt);
          break;
        case 'EXPENSE_PAYMENT':
        case 'CASH_OUTFLOW':
        case 'EMPLOYEE_DEBT_REPAYMENT':
          cashExpenses = cashExpenses.plus(amt);
          break;
        case 'REFUND_OUTFLOW':
          refundsOut = refundsOut.plus(amt);
          break;
        case 'TRANSFER_OUT':
          transfersOut = transfersOut.plus(amt);
          break;
        case 'CORRECTION':
          corrections = corrections.plus(amt);
          break;
      }
    }

    const balance = calculateExpectedCashBalance({
      openingBalance,
      cashRevenue,
      cashInflows,
      transfersIn,
      cashExpenses,
      refundsOut,
      transfersOut,
      corrections,
    });

    return { account, balance };
  }

  async recordManualInflow(
    actor: AuthUser,
    input: {
      cashAccountId: string;
      amount: MoneyInput;
      note: string;
      idempotencyKey?: string;
    }
  ): Promise<CashTransactionDTO> {
    const amount = assertPositiveAmount(input.amount, 'Kirim summasi');
    const note = input.note.trim();
    if (!note) {
      throw new Error('INVALID_INPUT: Kirim uchun izoh kiritilishi shart.');
    }

    const account = await this.repo.findAccountById(input.cashAccountId);
    if (!account || account.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Kassa topilmadi.');
    }
    if (actor.role !== 'ADMIN' && account.ownerId !== actor.id) {
      throw new Error('FORBIDDEN: Boshqa xodim kassasiga kirim kiritish taqiqlanadi.');
    }

    if (input.idempotencyKey) {
      const duplicate = await this.repo.findTransactionByIdempotencyKey(input.idempotencyKey);
      if (duplicate) {
        return duplicate;
      }
    }

    return this.repo.createTransaction({
      branchId: actor.branchId,
      cashAccountId: account.id,
      createdById: actor.id,
      type: 'CASH_INFLOW',
      source: 'MANUAL_INFLOW',
      amount,
      idempotencyKey: input.idempotencyKey,
      note,
    });
  }

  async recordOpeningBalance(
    actor: AuthUser,
    input: {
      cashAccountId: string;
      amount: MoneyInput;
      note?: string;
      idempotencyKey?: string;
    }
  ): Promise<CashTransactionDTO> {
    const amount = assertPositiveAmount(input.amount, 'Boshlang‘ich qoldiq');

    const account = await this.repo.findAccountById(input.cashAccountId);
    if (!account || account.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Kassa topilmadi.');
    }
    if (actor.role !== 'ADMIN' && account.ownerId !== actor.id) {
      throw new Error('FORBIDDEN: Faqat o‘z kassangizga boshlang‘ich qoldiq kirita olasiz.');
    }

    if (input.idempotencyKey) {
      const duplicate = await this.repo.findTransactionByIdempotencyKey(input.idempotencyKey);
      if (duplicate) {
        return duplicate;
      }
    }

    return this.repo.createTransaction({
      branchId: actor.branchId,
      cashAccountId: account.id,
      createdById: actor.id,
      type: 'OPENING_BALANCE',
      source: 'MORNING_OPENING',
      amount,
      idempotencyKey: input.idempotencyKey,
      note: input.note?.trim() || 'Ertalabki boshlang‘ich qoldiq',
    });
  }

  async transferCash(
    actor: AuthUser,
    input: {
      fromAccountId: string;
      toAccountId: string;
      amount: MoneyInput;
      note?: string;
      transferRef?: string;
    }
  ): Promise<CashTransferDTO> {
    const amount = assertPositiveAmount(input.amount, 'O‘tkazma summasi');

    if (input.fromAccountId === input.toAccountId) {
      throw new Error('INVALID_OPERATION: Bir xil kassaga o‘tkazma qilish mumkin emas.');
    }

    const fromAccount = await this.repo.findAccountById(input.fromAccountId);
    const toAccount = await this.repo.findAccountById(input.toAccountId);

    if (!fromAccount || !toAccount) {
      throw new Error('NOT_FOUND: Jo‘natuvchi yoki qabul qiluvchi kassa topilmadi.');
    }
    if (fromAccount.branchId !== actor.branchId || toAccount.branchId !== actor.branchId) {
      throw new Error('FORBIDDEN: Boshqa filial kassalariga o‘tkazma qilish mumkin emas.');
    }

    if (actor.role !== 'ADMIN' && fromAccount.ownerId !== actor.id) {
      throw new Error('FORBIDDEN: Siz faqat o‘z kassangizdan pul o‘tkaza olasiz.');
    }

    const transferRef = input.transferRef?.trim() || `TRF-${randomUUID()}`;
    const existing = await this.repo.findTransferByRef(transferRef);
    if (existing) {
      return existing;
    }

    return this.repo.executeTransfer({
      transferRef,
      branchId: actor.branchId,
      fromAccountId: fromAccount.id,
      toAccountId: toAccount.id,
      initiatedById: actor.id,
      amount,
      note: input.note?.trim(),
    });
  }
}

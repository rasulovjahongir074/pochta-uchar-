import { DebtStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../types/bot';
import {
  MoneyInput,
  ZERO,
  assertNonNegativeAmount,
  assertPositiveAmount,
  toDecimal,
} from '../../accounting/calculations/money';
import { CashService } from '../cash/cash.service';
import { ExpenseService } from '../expenses/expense.service';

export interface DebtRecordDTO {
  id: string;
  branchId: string;
  createdById: string;
  title: string;
  totalAmount: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  photoFileId: string | null;
  status: DebtStatus;
  notes: string | null;
  createdAt: Date;
}

export interface DebtRepository {
  findById(id: string): Promise<DebtRecordDTO | null>;
  create(input: {
    branchId: string;
    createdById: string;
    title: string;
    totalAmount: Prisma.Decimal;
    paidAmount: Prisma.Decimal;
    photoFileId?: string | null;
    status: DebtStatus;
    notes?: string | null;
  }): Promise<DebtRecordDTO>;
  updatePayment(
    id: string,
    paidAmount: Prisma.Decimal,
    status: DebtStatus
  ): Promise<DebtRecordDTO>;
  listByBranch(branchId: string, onlyOpen?: boolean): Promise<DebtRecordDTO[]>;
}

export class DebtService {
  constructor(
    private readonly repo: DebtRepository,
    private readonly expenseService: ExpenseService,
    private readonly cashService: CashService
  ) {}

  async createDebt(
    actor: AuthUser,
    input: {
      title: string;
      totalAmount: MoneyInput;
      initialPaidAmount?: MoneyInput;
      photoFileId?: string;
      notes?: string;
    }
  ): Promise<DebtRecordDTO> {
    const title = input.title.trim();
    if (title.length < 2) {
      throw new Error('INVALID_INPUT: Qarz nomi kamida 2 ta belgidan iborat bo‘lishi kerak.');
    }

    const total = assertPositiveAmount(input.totalAmount, 'Jami summa');
    const paid = assertNonNegativeAmount(
      input.initialPaidAmount ?? 0,
      'Hozir berilgan summa'
    );

    if (paid.gt(total)) {
      throw new Error('INVALID_AMOUNT: Berilgan summa jami summadan oshmasligi kerak.');
    }

    if (paid.gt(ZERO)) {
      const own = await this.cashService.getOrCreateEmployeeCashAccount(actor);
      await this.expenseService.recordExpense(actor, {
        amount: paid,
        category: 'Qarz to‘lovi',
        source: 'BRANCH_CASH',
        paymentMethod: 'CASH',
        cashAccountId: own.id,
        note: `${title} (jami ${total.toFixed(0)} dan ${paid.toFixed(0)})`,
        receiptFileId: input.photoFileId,
      });
    }

    const status: DebtStatus = paid.eq(total)
      ? 'PAID'
      : paid.gt(ZERO)
        ? 'PARTIAL'
        : 'OPEN';

    return this.repo.create({
      branchId: actor.branchId,
      createdById: actor.id,
      title,
      totalAmount: total,
      paidAmount: paid,
      photoFileId: input.photoFileId ?? null,
      status,
      notes: input.notes?.trim() || null,
    });
  }

  async payInstallment(
    actor: AuthUser,
    input: {
      debtId: string;
      payAmount: MoneyInput;
      note?: string;
    }
  ): Promise<DebtRecordDTO> {
    const debt = await this.repo.findById(input.debtId);
    if (!debt || debt.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Qarz yozuvi topilmadi.');
    }
    if (debt.status === 'PAID') {
      throw new Error('INVALID_OPERATION: Ushbu qarz allaqachon to‘liq yopilgan.');
    }

    const pay = assertPositiveAmount(input.payAmount, 'To‘lov summasi');
    const remaining = toDecimal(debt.totalAmount).minus(toDecimal(debt.paidAmount));
    if (pay.gt(remaining)) {
      throw new Error(
        `INVALID_AMOUNT: To‘lov qoldiq qarzdan (${remaining.toFixed(0)}) oshmasligi kerak.`
      );
    }

    const own = await this.cashService.getOrCreateEmployeeCashAccount(actor);
    await this.expenseService.recordExpense(actor, {
      amount: pay,
      category: 'Qarz to‘lovi',
      source: 'BRANCH_CASH',
      paymentMethod: 'CASH',
      cashAccountId: own.id,
      note: `${debt.title}${input.note ? ` — ${input.note.trim()}` : ''}`,
    });

    const newPaid = toDecimal(debt.paidAmount).plus(pay);
    const newStatus: DebtStatus = newPaid.eq(toDecimal(debt.totalAmount))
      ? 'PAID'
      : 'PARTIAL';

    return this.repo.updatePayment(debt.id, newPaid, newStatus);
  }

  async listOpenDebts(actor: AuthUser): Promise<DebtRecordDTO[]> {
    return this.repo.listByBranch(actor.branchId, true);
  }
}

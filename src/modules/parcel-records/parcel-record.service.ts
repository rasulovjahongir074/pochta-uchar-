import {
  ParcelRecordPaymentMethod,
  ParcelRecordStatus,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuthUser } from '../../types/bot';
import {
  MoneyInput,
  ZERO,
  assertNonNegativeAmount,
  toDecimal,
} from '../../accounting/calculations/money';
import { PaymentService } from '../payments/payment.service';
import { AuditService } from '../users/audit.service';
import { getDayRange } from '../../accounting/closing/daily-closing.service';

export interface ParcelRecordDTO {
  id: string;
  branchId: string;
  parcelCode: string;
  photoFileId: string;
  photoUrl: string | null;
  employeeId: string;
  employeeName?: string;
  amountReceived: Prisma.Decimal;
  paymentMethod: ParcelRecordPaymentMethod;
  paymentId: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  notes: string | null;
  status: ParcelRecordStatus;
  createdAt: Date;
}

export interface DuplicateAttemptDTO {
  id: string;
  parcelCode: string;
  attemptedByName: string;
  createdAt: Date;
}

export interface ParcelRecordAdminReport {
  date: Date;
  totalCount: number;
  draftCount: number;
  cashTotal: Prisma.Decimal;
  clickTotal: Prisma.Decimal;
  unpaidCount: number;
  duplicateAttempts: DuplicateAttemptDTO[];
  byEmployee: Array<{
    employeeId: string;
    employeeName: string;
    count: number;
    cashTotal: Prisma.Decimal;
    clickTotal: Prisma.Decimal;
    unpaidCount: number;
  }>;
  records: ParcelRecordDTO[];
}

export interface ParcelRecordRepository {
  findById(id: string): Promise<ParcelRecordDTO | null>;
  findByCode(parcelCode: string): Promise<ParcelRecordDTO | null>;
  createRecord(input: {
    branchId: string;
    parcelCode: string;
    photoFileId: string;
    photoUrl?: string | null;
    employeeId: string;
    amountReceived: Prisma.Decimal;
    paymentMethod: ParcelRecordPaymentMethod;
    paymentId?: string | null;
    recipientName?: string | null;
    recipientPhone?: string | null;
    notes?: string | null;
    status?: ParcelRecordStatus;
  }): Promise<ParcelRecordDTO>;
  updateRecord(
    id: string,
    input: {
      parcelCode: string;
      amountReceived: Prisma.Decimal;
      paymentMethod: ParcelRecordPaymentMethod;
      paymentId?: string | null;
      notes?: string | null;
      status: ParcelRecordStatus;
    }
  ): Promise<ParcelRecordDTO>;
  listEmployeeDrafts(branchId: string, employeeId: string): Promise<ParcelRecordDTO[]>;
  listByBranchAndDateRange(
    branchId: string,
    from: Date,
    to: Date
  ): Promise<ParcelRecordDTO[]>;
  listDuplicateAttempts(
    branchId: string,
    from: Date,
    to: Date
  ): Promise<DuplicateAttemptDTO[]>;
}

export class ParcelRecordService {
  constructor(
    private readonly repo: ParcelRecordRepository,
    private readonly paymentService: PaymentService,
    private readonly auditService: AuditService
  ) {}

  normalizeCode(rawCode: string): string {
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      throw new Error('INVALID_INPUT: Zakas ID raqami bo‘sh bo‘lishi mumkin emas.');
    }
    return code;
  }

  async checkDuplicate(
    actor: AuthUser,
    rawCode: string
  ): Promise<{ isDuplicate: boolean; existing: ParcelRecordDTO | null }> {
    const parcelCode = this.normalizeCode(rawCode);
    const existing = await this.repo.findByCode(parcelCode);

    if (existing) {
      await this.auditService.log({
        userId: actor.id,
        branchId: actor.branchId,
        action: 'DUPLICATE_PARCEL_RECORD_ATTEMPT',
        entityType: 'ParcelRecord',
        entityId: existing.id,
        details: {
          parcelCode,
          attemptedById: actor.id,
          attemptedByName: actor.fullName,
          existingEmployeeId: existing.employeeId,
        },
      });
      return { isDuplicate: true, existing };
    }

    return { isDuplicate: false, existing: null };
  }

  async createParcelRecord(
    actor: AuthUser,
    input: {
      parcelCode: string;
      photoFileId: string;
      photoUrl?: string;
      amountReceived: MoneyInput;
      paymentMethod: ParcelRecordPaymentMethod;
      recipientName?: string;
      recipientPhone?: string;
      notes?: string;
    }
  ): Promise<ParcelRecordDTO> {
    const parcelCode = this.normalizeCode(input.parcelCode);
    const photoFileId = input.photoFileId.trim();
    if (!photoFileId) {
      throw new Error('INVALID_INPUT: Zakas rasmi majburiy.');
    }

    const amount = assertNonNegativeAmount(input.amountReceived, 'Qabul qilingan summa');

    if (amount.gt(ZERO) && input.paymentMethod === 'NONE') {
      throw new Error(
        'INVALID_INPUT: Summa 0 dan katta bo‘lganda to‘lov turini (Naqd yoki Click) tanlang.'
      );
    }

    const effectiveMethod: ParcelRecordPaymentMethod = amount.eq(ZERO)
      ? 'NONE'
      : input.paymentMethod;

    const dup = await this.checkDuplicate(actor, parcelCode);
    if (dup.isDuplicate) {
      throw new Error('DUPLICATE: ⚠️ Bu zakas ID avval ro‘yxatga olingan.');
    }

    let paymentId: string | null = null;
    if (effectiveMethod === 'CASH' || effectiveMethod === 'CLICK') {
      const payment = await this.paymentService.recordPayment(actor, {
        amount,
        method: effectiveMethod,
        category: 'PARCEL_COD',
        idempotencyKey: `PARCEL-REC-${parcelCode}`,
        note: `Zakas #${parcelCode}${input.notes ? ` — ${input.notes.trim()}` : ''}`,
      });
      paymentId = payment.id;
    }

    const record = await this.repo.createRecord({
      branchId: actor.branchId,
      parcelCode,
      photoFileId,
      photoUrl: input.photoUrl ?? null,
      employeeId: actor.id,
      amountReceived: amount,
      paymentMethod: effectiveMethod,
      paymentId,
      recipientName: input.recipientName?.trim() || null,
      recipientPhone: input.recipientPhone?.trim() || null,
      notes: input.notes?.trim() || null,
    });

    void this.auditService
      .log({
        userId: actor.id,
        branchId: actor.branchId,
        action: 'PARCEL_RECORD_CREATED',
        entityType: 'ParcelRecord',
        entityId: record.id,
        details: {
          parcelCode,
          amountReceived: amount.toFixed(2),
          paymentMethod: effectiveMethod,
          paymentId,
        },
      })
      .catch(() => {});

    return record;
  }

  async createDraftRecord(
    actor: AuthUser,
    photoFileId: string
  ): Promise<ParcelRecordDTO> {
    const cleanFileId = photoFileId.trim();
    if (!cleanFileId) {
      throw new Error('INVALID_INPUT: Zakas rasmi majburiy.');
    }

    const tempCode = `DRAFT-${randomUUID().slice(0, 8).toUpperCase()}`;
    return this.repo.createRecord({
      branchId: actor.branchId,
      parcelCode: tempCode,
      photoFileId: cleanFileId,
      employeeId: actor.id,
      amountReceived: ZERO,
      paymentMethod: 'NONE',
      paymentId: null,
      status: 'DRAFT',
    });
  }

  async listEmployeeDrafts(actor: AuthUser): Promise<ParcelRecordDTO[]> {
    return this.repo.listEmployeeDrafts(actor.branchId, actor.id);
  }

  async completeDraftRecord(
    actor: AuthUser,
    input: {
      draftId: string;
      parcelCode: string;
      amountReceived: MoneyInput;
      paymentMethod: ParcelRecordPaymentMethod;
      recipientName?: string;
      recipientPhone?: string;
      notes?: string;
    }
  ): Promise<ParcelRecordDTO> {
    const draft = await this.repo.findById(input.draftId);
    if (!draft || draft.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Tugallanmagan zakas topilmadi.');
    }
    if (draft.status !== 'DRAFT') {
      throw new Error('INVALID_OPERATION: Ushbu zakas allaqachon yakunlangan.');
    }
    if (actor.role !== 'ADMIN' && draft.employeeId !== actor.id) {
      throw new Error('FORBIDDEN: Boshqa xodimning qoralamasini tahrirlash taqiqlanadi.');
    }

    const parcelCode = this.normalizeCode(input.parcelCode);
    const amount = assertNonNegativeAmount(input.amountReceived, 'Qabul qilingan summa');

    if (amount.gt(ZERO) && input.paymentMethod === 'NONE') {
      throw new Error(
        'INVALID_INPUT: Summa 0 dan katta bo‘lganda to‘lov turini (Naqd yoki Click) tanlang.'
      );
    }

    const effectiveMethod: ParcelRecordPaymentMethod = amount.eq(ZERO)
      ? 'NONE'
      : input.paymentMethod;

    const dup = await this.checkDuplicate(actor, parcelCode);
    if (dup.isDuplicate) {
      throw new Error('DUPLICATE: ⚠️ Bu zakas ID avval ro‘yxatga olingan.');
    }

    let paymentId: string | null = null;
    if (effectiveMethod === 'CASH' || effectiveMethod === 'CLICK') {
      const payment = await this.paymentService.recordPayment(actor, {
        amount,
        method: effectiveMethod,
        category: 'PARCEL_COD',
        idempotencyKey: `PARCEL-REC-${parcelCode}`,
        note: `Zakas #${parcelCode}${input.notes ? ` — ${input.notes.trim()}` : ''}`,
      });
      paymentId = payment.id;
    }

    const updated = await this.repo.updateRecord(draft.id, {
      parcelCode,
      amountReceived: amount,
      paymentMethod: effectiveMethod,
      paymentId,
      notes: input.notes?.trim() || null,
      status: 'RECORDED',
    });

    await this.auditService.log({
      userId: actor.id,
      branchId: actor.branchId,
      action: 'PARCEL_RECORD_COMPLETED_FROM_DRAFT',
      entityType: 'ParcelRecord',
      entityId: updated.id,
      details: {
        parcelCode,
        amountReceived: amount.toFixed(2),
        paymentMethod: effectiveMethod,
        paymentId,
      },
    });

    return updated;
  }

  async findByCode(actor: AuthUser, rawCode: string): Promise<ParcelRecordDTO | null> {
    const parcelCode = this.normalizeCode(rawCode);
    const rec = await this.repo.findByCode(parcelCode);
    if (!rec || rec.branchId !== actor.branchId) {
      return null;
    }
    return rec;
  }

  async cancelParcelRecord(
    actor: AuthUser,
    rawCode: string,
    reason = 'Xato kiritilgan zakas bekor qilindi'
  ): Promise<ParcelRecordDTO> {
    const parcelCode = this.normalizeCode(rawCode);
    const existing = await this.repo.findByCode(parcelCode);
    if (!existing || existing.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Zakas topilmadi.');
    }
    if (existing.status === 'CANCELLED') {
      throw new Error('INVALID_OPERATION: Ushbu zakas allaqachon bekor qilingan.');
    }
    if (actor.role !== 'ADMIN' && existing.employeeId !== actor.id) {
      throw new Error('FORBIDDEN: Faqat o‘zingiz kiritgan zakasni yoki administrator bekor qila oladi.');
    }

    const cleanReason = reason.trim() || 'Xato kiritilgan zakas bekor qilindi';
    const stamp = Date.now();

    if (existing.paymentId && toDecimal(existing.amountReceived).gt(ZERO)) {
      await this.paymentService.refundPayment(actor, {
        paymentId: existing.paymentId,
        amount: existing.amountReceived,
        reason: `Zakas #${parcelCode} bekor qilindi: ${cleanReason}`,
        idempotencyKey: `CANCEL-REF-${existing.paymentId}-${stamp}`,
      });
    }

    const updated = await this.repo.updateRecord(existing.id, {
      parcelCode: existing.parcelCode,
      amountReceived: ZERO,
      paymentMethod: 'NONE',
      paymentId: existing.paymentId,
      notes: `${existing.notes ? `${existing.notes} | ` : ''}[BEKOR QILINDI: ${cleanReason}]`,
      status: 'CANCELLED',
    });

    await this.auditService.log({
      userId: actor.id,
      branchId: actor.branchId,
      action: 'PARCEL_RECORD_CANCELLED',
      entityType: 'ParcelRecord',
      entityId: updated.id,
      details: {
        parcelCode,
        previousAmount: existing.amountReceived.toFixed(2),
        previousMethod: existing.paymentMethod,
        reason: cleanReason,
      },
    });

    return updated;
  }

  async correctParcelRecordPayment(
    actor: AuthUser,
    input: {
      parcelCode: string;
      newAmount: MoneyInput;
      newMethod: ParcelRecordPaymentMethod;
      reason: string;
    }
  ): Promise<ParcelRecordDTO> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Zakas to‘lovini faqat administrator tuzata oladi.');
    }
    const reason = input.reason.trim();
    if (!reason) {
      throw new Error('INVALID_INPUT: Tuzatish sababi kiritilishi shart.');
    }

    const parcelCode = this.normalizeCode(input.parcelCode);
    const existing = await this.repo.findByCode(parcelCode);
    if (!existing || existing.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Zakas topilmadi.');
    }

    const amount = assertNonNegativeAmount(input.newAmount, 'Yangi summa');
    if (amount.gt(ZERO) && input.newMethod === 'NONE') {
      throw new Error('INVALID_INPUT: Summa 0 dan katta bo‘lganda Naqd yoki Click tanlang.');
    }
    const effectiveMethod: ParcelRecordPaymentMethod = amount.eq(ZERO)
      ? 'NONE'
      : input.newMethod;

    const stamp = Date.now();

    // Reverse old payment if one existed (financial records are never deleted)
    if (existing.paymentId && toDecimal(existing.amountReceived).gt(ZERO)) {
      await this.paymentService.refundPayment(actor, {
        paymentId: existing.paymentId,
        amount: existing.amountReceived,
        reason: `Zakas #${parcelCode} tuzatish: ${reason}`,
        idempotencyKey: `CORR-REF-${existing.paymentId}-${stamp}`,
      });
    }

    let newPaymentId: string | null = null;
    if (effectiveMethod === 'CASH' || effectiveMethod === 'CLICK') {
      const payment = await this.paymentService.recordPayment(actor, {
        amount,
        method: effectiveMethod,
        category: 'PARCEL_COD',
        idempotencyKey: `CORR-PAY-${parcelCode}-${stamp}`,
        note: `Zakas #${parcelCode} (Tuzatildi: ${reason})`,
      });
      newPaymentId = payment.id;
    }

    const updated = await this.repo.updateRecord(existing.id, {
      parcelCode,
      amountReceived: amount,
      paymentMethod: effectiveMethod,
      paymentId: newPaymentId,
      notes: `Tuzatildi: ${reason}`,
      status: 'RECORDED',
    });

    await this.auditService.log({
      userId: actor.id,
      branchId: actor.branchId,
      action: 'PARCEL_RECORD_CORRECTED',
      entityType: 'ParcelRecord',
      entityId: updated.id,
      details: {
        parcelCode,
        oldAmount: toDecimal(existing.amountReceived).toFixed(2),
        oldMethod: existing.paymentMethod,
        newAmount: amount.toFixed(2),
        newMethod: effectiveMethod,
        reason,
      },
    });

    return updated;
  }

  async getAdminReport(
    actor: AuthUser,
    date: Date = new Date()
  ): Promise<ParcelRecordAdminReport> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Zakaslar hisobotini faqat administrator ko‘ra oladi.');
    }

    const { from, to } = getDayRange(date);

    const [allRecords, duplicateAttempts] = await Promise.all([
      this.repo.listByBranchAndDateRange(actor.branchId, from, to),
      this.repo.listDuplicateAttempts(actor.branchId, from, to),
    ]);

    const draftCount = allRecords.filter((r) => r.status === 'DRAFT').length;
    const records = allRecords.filter((r) => r.status !== 'DRAFT');
    const activeRecords = records.filter((r) => r.status !== 'CANCELLED');

    let cashTotal = ZERO;
    let clickTotal = ZERO;
    let unpaidCount = 0;

    const empMap = new Map<
      string,
      {
        employeeId: string;
        employeeName: string;
        count: number;
        cashTotal: Prisma.Decimal;
        clickTotal: Prisma.Decimal;
        unpaidCount: number;
      }
    >();

    for (const r of activeRecords) {
      const amt = toDecimal(r.amountReceived);
      if (r.paymentMethod === 'CASH') cashTotal = cashTotal.plus(amt);
      else if (r.paymentMethod === 'CLICK') clickTotal = clickTotal.plus(amt);
      else unpaidCount += 1;

      const empEntry = empMap.get(r.employeeId) ?? {
        employeeId: r.employeeId,
        employeeName: r.employeeName ?? 'Xodim',
        count: 0,
        cashTotal: ZERO,
        clickTotal: ZERO,
        unpaidCount: 0,
      };
      empEntry.count += 1;
      if (r.paymentMethod === 'CASH') empEntry.cashTotal = empEntry.cashTotal.plus(amt);
      else if (r.paymentMethod === 'CLICK') {
        empEntry.clickTotal = empEntry.clickTotal.plus(amt);
      } else {
        empEntry.unpaidCount += 1;
      }
      empMap.set(r.employeeId, empEntry);
    }

    return {
      date: from,
      totalCount: activeRecords.length,
      draftCount,
      cashTotal,
      clickTotal,
      unpaidCount,
      duplicateAttempts,
      byEmployee: Array.from(empMap.values()),
      records,
    };
  }
}

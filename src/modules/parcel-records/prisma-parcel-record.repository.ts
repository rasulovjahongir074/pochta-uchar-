import {
  ParcelRecordPaymentMethod,
  ParcelRecordStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import {
  DuplicateAttemptDTO,
  ParcelRecordDTO,
  ParcelRecordRepository,
} from './parcel-record.service';

export class PrismaParcelRecordRepository implements ParcelRecordRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(id: string): Promise<ParcelRecordDTO | null> {
    const rec = await this.prisma.parcelRecord.findUnique({
      where: { id },
      include: { employee: { select: { fullName: true } } },
    });
    if (!rec) return null;
    return {
      ...rec,
      employeeName: rec.employee.fullName,
    };
  }

  async findByCode(parcelCode: string): Promise<ParcelRecordDTO | null> {
    const rec = await this.prisma.parcelRecord.findUnique({
      where: { parcelCode },
      include: { employee: { select: { fullName: true } } },
    });
    if (!rec) return null;
    return {
      ...rec,
      employeeName: rec.employee.fullName,
    };
  }

  async createRecord(input: {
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
  }): Promise<ParcelRecordDTO> {
    const created = await this.prisma.parcelRecord.create({
      data: {
        branchId: input.branchId,
        parcelCode: input.parcelCode,
        photoFileId: input.photoFileId,
        photoUrl: input.photoUrl ?? null,
        employeeId: input.employeeId,
        amountReceived: input.amountReceived,
        paymentMethod: input.paymentMethod,
        paymentId: input.paymentId ?? null,
        recipientName: input.recipientName ?? null,
        recipientPhone: input.recipientPhone ?? null,
        notes: input.notes ?? null,
        status: input.status ?? ParcelRecordStatus.RECORDED,
      },
      include: { employee: { select: { fullName: true } } },
    });

    return {
      ...created,
      employeeName: created.employee.fullName,
    };
  }

  async updateRecord(
    id: string,
    input: {
      parcelCode: string;
      amountReceived: Prisma.Decimal;
      paymentMethod: ParcelRecordPaymentMethod;
      paymentId?: string | null;
      notes?: string | null;
      status: ParcelRecordStatus;
    }
  ): Promise<ParcelRecordDTO> {
    const updated = await this.prisma.parcelRecord.update({
      where: { id },
      data: {
        parcelCode: input.parcelCode,
        amountReceived: input.amountReceived,
        paymentMethod: input.paymentMethod,
        paymentId: input.paymentId ?? null,
        notes: input.notes ?? null,
        status: input.status,
      },
      include: { employee: { select: { fullName: true } } },
    });

    return {
      ...updated,
      employeeName: updated.employee.fullName,
    };
  }

  async listEmployeeDrafts(branchId: string, employeeId: string): Promise<ParcelRecordDTO[]> {
    const list = await this.prisma.parcelRecord.findMany({
      where: {
        branchId,
        employeeId,
        status: ParcelRecordStatus.DRAFT,
      },
      include: { employee: { select: { fullName: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return list.map((r) => ({
      ...r,
      employeeName: r.employee.fullName,
    }));
  }

  async listByBranchAndDateRange(
    branchId: string,
    from: Date,
    to: Date
  ): Promise<ParcelRecordDTO[]> {
    const list = await this.prisma.parcelRecord.findMany({
      where: {
        branchId,
        createdAt: { gte: from, lte: to },
      },
      include: { employee: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
    });

    return list.map((r) => ({
      ...r,
      employeeName: r.employee.fullName,
    }));
  }

  async listDuplicateAttempts(
    branchId: string,
    from: Date,
    to: Date
  ): Promise<DuplicateAttemptDTO[]> {
    const logs = await this.prisma.auditLog.findMany({
      where: {
        branchId,
        action: 'DUPLICATE_PARCEL_RECORD_ATTEMPT',
        createdAt: { gte: from, lte: to },
      },
      include: { user: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
    });

    return logs.map((l) => {
      const details = (l.details ?? {}) as Record<string, unknown>;
      return {
        id: l.id,
        parcelCode: String(details.parcelCode ?? ''),
        attemptedByName: l.user?.fullName ?? String(details.attemptedByName ?? 'Xodim'),
        createdAt: l.createdAt,
      };
    });
  }
}

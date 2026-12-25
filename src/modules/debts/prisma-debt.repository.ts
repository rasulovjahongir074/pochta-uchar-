import { DebtStatus, Prisma, PrismaClient } from '@prisma/client';
import { DebtRecordDTO, DebtRepository } from './debt.service';

export class PrismaDebtRepository implements DebtRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(id: string): Promise<DebtRecordDTO | null> {
    return this.prisma.debtRecord.findUnique({ where: { id } });
  }

  async create(input: {
    branchId: string;
    createdById: string;
    title: string;
    totalAmount: Prisma.Decimal;
    paidAmount: Prisma.Decimal;
    photoFileId?: string | null;
    status: DebtStatus;
    notes?: string | null;
  }): Promise<DebtRecordDTO> {
    return this.prisma.debtRecord.create({
      data: {
        branchId: input.branchId,
        createdById: input.createdById,
        title: input.title,
        totalAmount: input.totalAmount,
        paidAmount: input.paidAmount,
        photoFileId: input.photoFileId ?? null,
        status: input.status,
        notes: input.notes ?? null,
      },
    });
  }

  async updatePayment(
    id: string,
    paidAmount: Prisma.Decimal,
    status: DebtStatus
  ): Promise<DebtRecordDTO> {
    return this.prisma.debtRecord.update({
      where: { id },
      data: { paidAmount, status },
    });
  }

  async listByBranch(branchId: string, onlyOpen = false): Promise<DebtRecordDTO[]> {
    return this.prisma.debtRecord.findMany({
      where: {
        branchId,
        ...(onlyOpen ? { status: { in: [DebtStatus.OPEN, DebtStatus.PARTIAL] } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}

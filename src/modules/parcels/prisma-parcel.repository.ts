import { ParcelPaymentStatus, ParcelStatus, Prisma, PrismaClient } from '@prisma/client';
import { CustomerDTO } from '../customers/customer.service';
import { ParcelDTO, ParcelHistoryDTO, ParcelRepository } from './parcel.service';

export class PrismaParcelRepository implements ParcelRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(parcelId: string): Promise<ParcelDTO | null> {
    return this.prisma.parcel.findUnique({ where: { id: parcelId } });
  }

  async findByTrackingNumber(trackingNumber: string): Promise<ParcelDTO | null> {
    return this.prisma.parcel.findUnique({ where: { trackingNumber } });
  }

  async findCustomerById(customerId: string): Promise<CustomerDTO | null> {
    return this.prisma.customer.findUnique({ where: { id: customerId } });
  }

  async createParcel(input: {
    trackingNumber: string;
    branchId: string;
    customerId: string;
    customerName: string;
    customerPhone: string;
    parcelAmount: Prisma.Decimal;
    amountDue: Prisma.Decimal;
    status: ParcelStatus;
    arrivedAt?: Date | null;
    receivedById: string;
    notes?: string;
  }): Promise<ParcelDTO> {
    return this.prisma.$transaction(async (tx) => {
      const parcel = await tx.parcel.create({
        data: {
          trackingNumber: input.trackingNumber,
          branchId: input.branchId,
          customerId: input.customerId,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          parcelAmount: input.parcelAmount,
          amountDue: input.amountDue,
          status: input.status,
          arrivedAt: input.arrivedAt ?? null,
          receivedById: input.receivedById,
          notes: input.notes ?? null,
        },
      });

      await tx.parcelStatusHistory.create({
        data: {
          parcelId: parcel.id,
          fromStatus: null,
          toStatus: input.status,
          changedById: input.receivedById,
          note: 'Posilka ro‘yxatga olindi',
        },
      });

      return parcel;
    });
  }

  async updateStatus(input: {
    parcelId: string;
    fromStatus: ParcelStatus;
    toStatus: ParcelStatus;
    changedById: string;
    arrivedAt?: Date | null;
    deliveredById?: string | null;
    deliveredAt?: Date | null;
    amountPaid?: Prisma.Decimal;
    paymentStatus?: ParcelPaymentStatus;
    note?: string;
  }): Promise<ParcelDTO> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.parcel.update({
        where: { id: input.parcelId },
        data: {
          status: input.toStatus,
          ...(input.arrivedAt !== undefined ? { arrivedAt: input.arrivedAt } : {}),
          ...(input.deliveredById !== undefined ? { deliveredById: input.deliveredById } : {}),
          ...(input.deliveredAt !== undefined ? { deliveredAt: input.deliveredAt } : {}),
          ...(input.amountPaid !== undefined ? { amountPaid: input.amountPaid } : {}),
          ...(input.paymentStatus !== undefined ? { paymentStatus: input.paymentStatus } : {}),
        },
      });

      await tx.parcelStatusHistory.create({
        data: {
          parcelId: input.parcelId,
          fromStatus: input.fromStatus,
          toStatus: input.toStatus,
          changedById: input.changedById,
          note: input.note ?? null,
        },
      });

      return updated;
    });
  }

  async listHistory(parcelId: string): Promise<ParcelHistoryDTO[]> {
    return this.prisma.parcelStatusHistory.findMany({
      where: { parcelId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async listByBranch(branchId: string, status?: ParcelStatus): Promise<ParcelDTO[]> {
    return this.prisma.parcel.findMany({
      where: {
        branchId,
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listByCustomer(customerId: string): Promise<ParcelDTO[]> {
    return this.prisma.parcel.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async countByBranch(branchId: string): Promise<number> {
    return this.prisma.parcel.count({ where: { branchId } });
  }
}

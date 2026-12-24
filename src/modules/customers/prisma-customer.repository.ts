import { PrismaClient, VisitSource } from '@prisma/client';
import {
  CustomerDTO,
  CustomerRepository,
  CustomerVisitDTO,
} from './customer.service';

export class PrismaCustomerRepository implements CustomerRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(customerId: string): Promise<CustomerDTO | null> {
    return this.prisma.customer.findUnique({ where: { id: customerId } });
  }

  async findByPhone(branchId: string, phone: string): Promise<CustomerDTO | null> {
    return this.prisma.customer.findUnique({
      where: { branchId_phone: { branchId, phone } },
    });
  }

  async findByQrCode(qrCode: string): Promise<CustomerDTO | null> {
    return this.prisma.customer.findUnique({ where: { qrCode } });
  }

  async create(input: {
    branchId: string;
    fullName: string;
    phone: string;
    qrCode: string;
    notes?: string;
  }): Promise<CustomerDTO> {
    return this.prisma.customer.create({
      data: {
        branchId: input.branchId,
        fullName: input.fullName,
        phone: input.phone,
        qrCode: input.qrCode,
        notes: input.notes ?? null,
      },
    });
  }

  async findVisitByQrScanKey(qrScanKey: string): Promise<CustomerVisitDTO | null> {
    return this.prisma.customerVisit.findUnique({ where: { qrScanKey } });
  }

  async findRecentQrVisit(
    customerId: string,
    since: Date
  ): Promise<CustomerVisitDTO | null> {
    return this.prisma.customerVisit.findFirst({
      where: {
        customerId,
        source: VisitSource.QR_SCAN,
        visitDate: { gte: since },
      },
      orderBy: { visitDate: 'desc' },
    });
  }

  async createVisit(input: {
    branchId: string;
    customerId: string;
    recordedById: string;
    source: VisitSource;
    qrScanKey?: string;
    notes?: string;
  }): Promise<CustomerVisitDTO> {
    return this.prisma.customerVisit.create({
      data: {
        branchId: input.branchId,
        customerId: input.customerId,
        recordedById: input.recordedById,
        source: input.source,
        qrScanKey: input.qrScanKey ?? null,
        notes: input.notes ?? null,
      },
    });
  }

  async listVisitsByCustomer(customerId: string): Promise<CustomerVisitDTO[]> {
    return this.prisma.customerVisit.findMany({
      where: { customerId },
      orderBy: { visitDate: 'desc' },
    });
  }

  async countCustomers(branchId: string): Promise<number> {
    return this.prisma.customer.count({ where: { branchId } });
  }

  async countVisits(branchId: string): Promise<number> {
    return this.prisma.customerVisit.count({ where: { branchId } });
  }
}

import { VisitSource } from '@prisma/client';
import { AuthUser } from '../../types/bot';
import { randomUUID } from 'node:crypto';

export interface CustomerDTO {
  id: string;
  branchId: string;
  fullName: string;
  phone: string;
  qrCode: string;
  notes: string | null;
  createdAt: Date;
}

export interface CustomerVisitDTO {
  id: string;
  branchId: string;
  customerId: string;
  recordedById: string;
  source: VisitSource;
  visitDate: Date;
  qrScanKey: string | null;
  notes: string | null;
}

export interface CustomerRepository {
  findById(customerId: string): Promise<CustomerDTO | null>;
  findByPhone(branchId: string, phone: string): Promise<CustomerDTO | null>;
  findByQrCode(qrCode: string): Promise<CustomerDTO | null>;
  create(input: {
    branchId: string;
    fullName: string;
    phone: string;
    qrCode: string;
    notes?: string;
  }): Promise<CustomerDTO>;
  findVisitByQrScanKey(qrScanKey: string): Promise<CustomerVisitDTO | null>;
  findRecentQrVisit(customerId: string, since: Date): Promise<CustomerVisitDTO | null>;
  createVisit(input: {
    branchId: string;
    customerId: string;
    recordedById: string;
    source: VisitSource;
    qrScanKey?: string;
    notes?: string;
  }): Promise<CustomerVisitDTO>;
  listVisitsByCustomer(customerId: string): Promise<CustomerVisitDTO[]>;
  countCustomers(branchId: string): Promise<number>;
  countVisits(branchId: string): Promise<number>;
}

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 9) {
    return `+998${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('998')) {
    return `+${digits}`;
  }
  if (digits.length < 7) {
    throw new Error('INVALID_INPUT: Telefon raqami noto‘g‘ri formatda.');
  }
  return `+${digits}`;
}

export class CustomerService {
  private readonly qrCooldownMs = 5 * 60 * 1000;

  constructor(private readonly repo: CustomerRepository) {}

  async createCustomer(
    actor: AuthUser,
    input: { fullName: string; phone: string; notes?: string }
  ): Promise<CustomerDTO> {
    const fullName = input.fullName.trim();
    if (fullName.length < 2) {
      throw new Error('INVALID_INPUT: Mijoz ismi kamida 2 ta belgidan iborat bo‘lishi kerak.');
    }

    const phone = normalizePhone(input.phone);
    const existing = await this.repo.findByPhone(actor.branchId, phone);
    if (existing) {
      throw new Error('DUPLICATE: Ushbu telefon raqami bilan mijoz allaqachon mavjud.');
    }

    const qrCode = `UE-QR-${randomUUID().slice(0, 8).toUpperCase()}`;

    return this.repo.create({
      branchId: actor.branchId,
      fullName,
      phone,
      qrCode,
      notes: input.notes?.trim(),
    });
  }

  async findByPhone(actor: AuthUser, rawPhone: string): Promise<CustomerDTO | null> {
    const phone = normalizePhone(rawPhone);
    return this.repo.findByPhone(actor.branchId, phone);
  }

  async findByQrCode(actor: AuthUser, qrCode: string): Promise<CustomerDTO | null> {
    const customer = await this.repo.findByQrCode(qrCode.trim());
    if (!customer || customer.branchId !== actor.branchId) {
      return null;
    }
    return customer;
  }

  async recordVisit(
    actor: AuthUser,
    input: {
      customerId: string;
      source: VisitSource;
      qrScanKey?: string;
      notes?: string;
      now?: Date;
    }
  ): Promise<{ visit: CustomerVisitDTO; isDuplicate: boolean }> {
    const customer = await this.repo.findById(input.customerId);
    if (!customer || customer.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Mijoz topilmadi.');
    }

    if (input.qrScanKey) {
      const existingByKey = await this.repo.findVisitByQrScanKey(input.qrScanKey);
      if (existingByKey) {
        return { visit: existingByKey, isDuplicate: true };
      }
    }

    if (input.source === 'QR_SCAN') {
      const now = input.now ?? new Date();
      const since = new Date(now.getTime() - this.qrCooldownMs);
      const recent = await this.repo.findRecentQrVisit(customer.id, since);
      if (recent) {
        return { visit: recent, isDuplicate: true };
      }
    }

    const visit = await this.repo.createVisit({
      branchId: actor.branchId,
      customerId: customer.id,
      recordedById: actor.id,
      source: input.source,
      qrScanKey: input.qrScanKey,
      notes: input.notes?.trim(),
    });

    return { visit, isDuplicate: false };
  }

  async recordVisitByQr(
    actor: AuthUser,
    qrCode: string,
    qrScanKey?: string
  ): Promise<{ customer: CustomerDTO; visit: CustomerVisitDTO; isDuplicate: boolean }> {
    const customer = await this.findByQrCode(actor, qrCode);
    if (!customer) {
      throw new Error('NOT_FOUND: Ushbu QR kod bo‘yicha mijoz topilmadi.');
    }

    const result = await this.recordVisit(actor, {
      customerId: customer.id,
      source: 'QR_SCAN',
      qrScanKey,
    });

    return { customer, ...result };
  }

  async getCustomerVisits(actor: AuthUser, customerId: string): Promise<CustomerVisitDTO[]> {
    const customer = await this.repo.findById(customerId);
    if (!customer || customer.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Mijoz topilmadi.');
    }
    return this.repo.listVisitsByCustomer(customerId);
  }

  async getCustomerStats(actor: AuthUser): Promise<{
    customerCount: number;
    visitCount: number;
  }> {
    const [customerCount, visitCount] = await Promise.all([
      this.repo.countCustomers(actor.branchId),
      this.repo.countVisits(actor.branchId),
    ]);
    return { customerCount, visitCount };
  }
}

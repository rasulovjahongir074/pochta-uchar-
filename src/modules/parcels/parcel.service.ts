import {
  ParcelPaymentStatus,
  ParcelStatus,
  PaymentCategory,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import { AuthUser } from '../../types/bot';
import {
  MoneyInput,
  ZERO,
  assertNonNegativeAmount,
  toDecimal,
} from '../../accounting/calculations/money';
import { CustomerDTO } from '../customers/customer.service';
import { PaymentService } from '../payments/payment.service';

export interface ParcelDTO {
  id: string;
  trackingNumber: string;
  branchId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  arrivedAt: Date | null;
  parcelAmount: Prisma.Decimal;
  amountDue: Prisma.Decimal;
  amountPaid: Prisma.Decimal;
  currency: string;
  paymentStatus: ParcelPaymentStatus;
  status: ParcelStatus;
  receivedById: string | null;
  deliveredById: string | null;
  deliveredAt: Date | null;
  notes: string | null;
  createdAt: Date;
}

export interface ParcelHistoryDTO {
  id: string;
  parcelId: string;
  fromStatus: ParcelStatus | null;
  toStatus: ParcelStatus;
  changedById: string;
  note: string | null;
  createdAt: Date;
}

export interface ParcelRepository {
  findById(parcelId: string): Promise<ParcelDTO | null>;
  findByTrackingNumber(trackingNumber: string): Promise<ParcelDTO | null>;
  findCustomerById(customerId: string): Promise<CustomerDTO | null>;
  createParcel(input: {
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
  }): Promise<ParcelDTO>;
  updateStatus(input: {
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
  }): Promise<ParcelDTO>;
  listHistory(parcelId: string): Promise<ParcelHistoryDTO[]>;
  listByBranch(branchId: string, status?: ParcelStatus): Promise<ParcelDTO[]>;
  listByCustomer(customerId: string): Promise<ParcelDTO[]>;
  countByBranch(branchId: string): Promise<number>;
}

export function computeParcelPaymentStatus(
  amountDue: Prisma.Decimal,
  amountPaid: Prisma.Decimal
): ParcelPaymentStatus {
  if (amountDue.eq(ZERO) && amountPaid.eq(ZERO)) {
    return 'PAID';
  }
  if (amountPaid.lte(ZERO)) {
    return 'UNPAID';
  }
  if (amountPaid.lt(amountDue)) {
    return 'PARTIAL';
  }
  return 'PAID';
}

export class ParcelService {
  constructor(
    private readonly repo: ParcelRepository,
    private readonly paymentService: PaymentService
  ) {}

  async createParcel(
    actor: AuthUser,
    input: {
      trackingNumber: string;
      customerId: string;
      parcelAmount: MoneyInput;
      amountDue: MoneyInput;
      arrivedNow?: boolean;
      notes?: string;
    }
  ): Promise<ParcelDTO> {
    const trackingNumber = input.trackingNumber.trim().toUpperCase();
    if (!trackingNumber) {
      throw new Error('INVALID_INPUT: Tracking raqami bo‘sh bo‘lishi mumkin emas.');
    }

    const existing = await this.repo.findByTrackingNumber(trackingNumber);
    if (existing) {
      throw new Error('DUPLICATE: Ushbu tracking raqami bilan posilka allaqachon mavjud.');
    }

    const customer = await this.repo.findCustomerById(input.customerId);
    if (!customer || customer.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Mijoz topilmadi.');
    }

    const parcelAmount = assertNonNegativeAmount(input.parcelAmount, 'Posilka summasi');
    const amountDue = assertNonNegativeAmount(input.amountDue, 'Undiriladigan summa');
    const status: ParcelStatus = input.arrivedNow ? 'ARRIVED_AT_BRANCH' : 'PENDING';

    return this.repo.createParcel({
      trackingNumber,
      branchId: actor.branchId,
      customerId: customer.id,
      customerName: customer.fullName,
      customerPhone: customer.phone,
      parcelAmount,
      amountDue,
      status,
      arrivedAt: input.arrivedNow ? new Date() : null,
      receivedById: actor.id,
      notes: input.notes?.trim(),
    });
  }

  async findByTrackingNumber(actor: AuthUser, trackingNumber: string): Promise<ParcelDTO | null> {
    const parcel = await this.repo.findByTrackingNumber(trackingNumber.trim().toUpperCase());
    if (!parcel || parcel.branchId !== actor.branchId) {
      return null;
    }
    return parcel;
  }

  async updateStatus(
    actor: AuthUser,
    parcelId: string,
    toStatus: ParcelStatus,
    note?: string
  ): Promise<ParcelDTO> {
    const parcel = await this.repo.findById(parcelId);
    if (!parcel || parcel.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Posilka topilmadi.');
    }

    if (parcel.status === 'DELIVERED' && toStatus === 'DELIVERED') {
      throw new Error('INVALID_OPERATION: Ushbu posilka allaqachon topshirilgan.');
    }
    if (parcel.status === 'DELIVERED' && (toStatus === 'RETURNING' || toStatus === 'RETURNED')) {
      throw new Error('INVALID_OPERATION: Topshirilgan posilkani qaytarilgan deb belgilab bo‘lmaydi.');
    }

    return this.repo.updateStatus({
      parcelId: parcel.id,
      fromStatus: parcel.status,
      toStatus,
      changedById: actor.id,
      arrivedAt: toStatus === 'ARRIVED_AT_BRANCH' ? new Date() : parcel.arrivedAt,
      deliveredById: toStatus === 'DELIVERED' ? actor.id : parcel.deliveredById,
      deliveredAt: toStatus === 'DELIVERED' ? new Date() : parcel.deliveredAt,
      note: note?.trim(),
    });
  }

  async deliverParcel(
    actor: AuthUser,
    input: {
      parcelId: string;
      payment?: {
        amount: MoneyInput;
        method: PaymentMethod;
        category: PaymentCategory;
        idempotencyKey?: string;
        note?: string;
      };
      note?: string;
    }
  ): Promise<ParcelDTO> {
    const parcel = await this.repo.findById(input.parcelId);
    if (!parcel || parcel.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Posilka topilmadi.');
    }
    if (parcel.status === 'DELIVERED') {
      throw new Error('INVALID_OPERATION: Ushbu posilka allaqachon topshirilgan.');
    }
    if (parcel.status === 'RETURNED') {
      throw new Error('INVALID_OPERATION: Qaytarilgan posilkani topshirib bo‘lmaydi.');
    }

    let newAmountPaid = toDecimal(parcel.amountPaid);

    if (input.payment) {
      const payment = await this.paymentService.recordPayment(actor, {
        amount: input.payment.amount,
        method: input.payment.method,
        category: input.payment.category,
        parcelId: parcel.id,
        customerId: parcel.customerId,
        idempotencyKey: input.payment.idempotencyKey ?? `PARCEL-DELIVER-${parcel.id}`,
        note: input.payment.note ?? `Posilka ${parcel.trackingNumber} topshirildi`,
      });
      newAmountPaid = newAmountPaid.plus(payment.amount);
    }

    const paymentStatus = computeParcelPaymentStatus(
      toDecimal(parcel.amountDue),
      newAmountPaid
    );

    return this.repo.updateStatus({
      parcelId: parcel.id,
      fromStatus: parcel.status,
      toStatus: 'DELIVERED',
      changedById: actor.id,
      deliveredById: actor.id,
      deliveredAt: new Date(),
      amountPaid: newAmountPaid,
      paymentStatus,
      note: input.note?.trim() ?? 'Posilka mijozga topshirildi',
    });
  }

  async getParcelHistory(actor: AuthUser, parcelId: string): Promise<ParcelHistoryDTO[]> {
    const parcel = await this.repo.findById(parcelId);
    if (!parcel || parcel.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Posilka topilmadi.');
    }
    return this.repo.listHistory(parcelId);
  }

  async listCustomerParcels(actor: AuthUser, customerId: string): Promise<ParcelDTO[]> {
    const customer = await this.repo.findCustomerById(customerId);
    if (!customer || customer.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Mijoz topilmadi.');
    }
    return this.repo.listByCustomer(customerId);
  }

  async getParcelStats(actor: AuthUser): Promise<{
    totalParcels: number;
    pendingOrInBranch: number;
    delivered: number;
    returned: number;
  }> {
    const all = await this.repo.listByBranch(actor.branchId);
    let delivered = 0;
    let returned = 0;
    let pendingOrInBranch = 0;

    for (const p of all) {
      if (p.status === 'DELIVERED') delivered += 1;
      else if (p.status === 'RETURNED' || p.status === 'RETURNING') returned += 1;
      else pendingOrInBranch += 1;
    }

    return {
      totalParcels: all.length,
      pendingOrInBranch,
      delivered,
      returned,
    };
  }
}

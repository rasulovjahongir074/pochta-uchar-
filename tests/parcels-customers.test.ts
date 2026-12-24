import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  CustomerDTO,
  CustomerRepository,
  CustomerService,
  CustomerVisitDTO,
} from '../src/modules/customers/customer.service';
import {
  ParcelDTO,
  ParcelHistoryDTO,
  ParcelRepository,
  ParcelService,
} from '../src/modules/parcels/parcel.service';
import {
  PaymentDTO,
  PaymentRepository,
  PaymentService,
} from '../src/modules/payments/payment.service';
import { AuthUser } from '../src/types/bot';

const emp1: AuthUser = {
  id: 'u-emp1',
  telegramId: 2001n,
  fullName: '1-Xodim',
  username: 'emp1',
  phone: null,
  role: 'EMPLOYEE',
  branchId: 'b-1',
  branchName: 'Asosiy Filial',
  isActive: true,
};

function makeParcelCustomerStore() {
  const customers: CustomerDTO[] = [];
  const visits: CustomerVisitDTO[] = [];
  const parcels: ParcelDTO[] = [];
  const histories: ParcelHistoryDTO[] = [];
  const payments: PaymentDTO[] = [];

  const customerRepo: CustomerRepository = {
    async findById(id) {
      return customers.find((c) => c.id === id) ?? null;
    },
    async findByPhone(branchId, phone) {
      return customers.find((c) => c.branchId === branchId && c.phone === phone) ?? null;
    },
    async findByQrCode(qrCode) {
      return customers.find((c) => c.qrCode === qrCode) ?? null;
    },
    async create(input) {
      const c: CustomerDTO = {
        id: `cust-${customers.length + 1}`,
        branchId: input.branchId,
        fullName: input.fullName,
        phone: input.phone,
        qrCode: input.qrCode,
        notes: input.notes ?? null,
        createdAt: new Date(),
      };
      customers.push(c);
      return c;
    },
    async findVisitByQrScanKey(key) {
      return visits.find((v) => v.qrScanKey === key) ?? null;
    },
    async findRecentQrVisit(customerId, since) {
      return (
        visits.find(
          (v) =>
            v.customerId === customerId &&
            v.source === 'QR_SCAN' &&
            v.visitDate.getTime() >= since.getTime()
        ) ?? null
      );
    },
    async createVisit(input) {
      const v: CustomerVisitDTO = {
        id: `vis-${visits.length + 1}`,
        branchId: input.branchId,
        customerId: input.customerId,
        recordedById: input.recordedById,
        source: input.source,
        visitDate: new Date(),
        qrScanKey: input.qrScanKey ?? null,
        notes: input.notes ?? null,
      };
      visits.push(v);
      return v;
    },
    async listVisitsByCustomer(customerId) {
      return visits.filter((v) => v.customerId === customerId);
    },
    async countCustomers(branchId) {
      return customers.filter((c) => c.branchId === branchId).length;
    },
    async countVisits(branchId) {
      return visits.filter((v) => v.branchId === branchId).length;
    },
  };

  const paymentRepo: PaymentRepository = {
    async findById(id) {
      return payments.find((p) => p.id === id) ?? null;
    },
    async findByIdempotencyKey(key) {
      return payments.find((p) => p.idempotencyKey === key) ?? null;
    },
    async findRefundByIdempotencyKey() {
      return null;
    },
    async sumRefundsForPayment() {
      return new Prisma.Decimal(0);
    },
    async ensureEmployeeCashAccountId() {
      return 'acc-emp1';
    },
    async getDefaultCompanyAccountId() {
      return 'comp-click-1';
    },
    async createCashPayment(input) {
      const p: PaymentDTO = {
        id: `pay-${payments.length + 1}`,
        branchId: input.branchId,
        parcelId: input.parcelId ?? null,
        customerId: input.customerId ?? null,
        receivedById: input.receivedById,
        amount: input.amount,
        currency: 'UZS',
        method: 'CASH',
        category: input.category,
        status: 'CONFIRMED',
        idempotencyKey: input.idempotencyKey ?? null,
        note: input.note ?? null,
        paidAt: new Date(),
      };
      payments.push(p);
      return p;
    },
    async createClickPayment(input) {
      const p: PaymentDTO = {
        id: `pay-${payments.length + 1}`,
        branchId: input.branchId,
        parcelId: input.parcelId ?? null,
        customerId: input.customerId ?? null,
        receivedById: input.receivedById,
        amount: input.amount,
        currency: 'UZS',
        method: 'CLICK',
        category: input.category,
        status: 'CONFIRMED',
        idempotencyKey: input.idempotencyKey ?? null,
        note: input.note ?? null,
        paidAt: new Date(),
      };
      payments.push(p);
      return p;
    },
    async createRefund() {
      throw new Error('Not used');
    },
    async listBranchPayments(branchId) {
      return payments.filter((p) => p.branchId === branchId);
    },
    async listClickTransactions() {
      return [];
    },
    async reconcileClickTransaction() {
      throw new Error('Not used');
    },
  };

  const parcelRepo: ParcelRepository = {
    async findById(id) {
      return parcels.find((p) => p.id === id) ?? null;
    },
    async findByTrackingNumber(tn) {
      return parcels.find((p) => p.trackingNumber === tn) ?? null;
    },
    async findCustomerById(id) {
      return customers.find((c) => c.id === id) ?? null;
    },
    async createParcel(input) {
      const p: ParcelDTO = {
        id: `pcl-${parcels.length + 1}`,
        trackingNumber: input.trackingNumber,
        branchId: input.branchId,
        customerId: input.customerId,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        arrivedAt: input.arrivedAt ?? null,
        parcelAmount: input.parcelAmount,
        amountDue: input.amountDue,
        amountPaid: new Prisma.Decimal(0),
        currency: 'UZS',
        paymentStatus: 'UNPAID',
        status: input.status,
        receivedById: input.receivedById,
        deliveredById: null,
        deliveredAt: null,
        notes: input.notes ?? null,
        createdAt: new Date(),
      };
      parcels.push(p);
      histories.push({
        id: `hist-${histories.length + 1}`,
        parcelId: p.id,
        fromStatus: null,
        toStatus: input.status,
        changedById: input.receivedById,
        note: 'Ro‘yxatga olindi',
        createdAt: new Date(),
      });
      return p;
    },
    async updateStatus(input) {
      const p = parcels.find((x) => x.id === input.parcelId)!;
      p.status = input.toStatus;
      if (input.arrivedAt !== undefined) p.arrivedAt = input.arrivedAt;
      if (input.deliveredById !== undefined) p.deliveredById = input.deliveredById;
      if (input.deliveredAt !== undefined) p.deliveredAt = input.deliveredAt;
      if (input.amountPaid !== undefined) p.amountPaid = input.amountPaid;
      if (input.paymentStatus !== undefined) p.paymentStatus = input.paymentStatus;
      histories.push({
        id: `hist-${histories.length + 1}`,
        parcelId: p.id,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        changedById: input.changedById,
        note: input.note ?? null,
        createdAt: new Date(),
      });
      return p;
    },
    async listHistory(parcelId) {
      return histories.filter((h) => h.parcelId === parcelId);
    },
    async listByBranch(branchId, status) {
      return parcels.filter(
        (p) => p.branchId === branchId && (!status || p.status === status)
      );
    },
    async listByCustomer(customerId) {
      return parcels.filter((p) => p.customerId === customerId);
    },
    async countByBranch(branchId) {
      return parcels.filter((p) => p.branchId === branchId).length;
    },
  };

  return { customerRepo, parcelRepo, paymentRepo, payments };
}

describe('Customers, QR Visits & Parcels', () => {
  it('11: prevents duplicate QR visits and tracks customerCount vs visitCount separately', async () => {
    const { customerRepo } = makeParcelCustomerStore();
    const customerService = new CustomerService(customerRepo);

    const c = await customerService.createCustomer(emp1, {
      fullName: 'Jasur Karimov',
      phone: '901234567',
    });
    expect(c.phone).toBe('+998901234567');
    expect(c.qrCode).toMatch(/^UE-QR-/);

    const first = await customerService.recordVisitByQr(emp1, c.qrCode, 'SCAN-1');
    expect(first.isDuplicate).toBe(false);

    // Same scan key -> duplicate
    const second = await customerService.recordVisitByQr(emp1, c.qrCode, 'SCAN-1');
    expect(second.isDuplicate).toBe(true);
    expect(second.visit.id).toBe(first.visit.id);

    // Different scan key within cooldown -> still prevented as duplicate
    const third = await customerService.recordVisitByQr(emp1, c.qrCode, 'SCAN-2');
    expect(third.isDuplicate).toBe(true);

    // Manual button click creates a new visit
    const manual = await customerService.recordVisit(emp1, {
      customerId: c.id,
      source: 'MANUAL_BUTTON',
    });
    expect(manual.isDuplicate).toBe(false);

    const stats = await customerService.getCustomerStats(emp1);
    expect(stats.customerCount).toBe(1);
    expect(stats.visitCount).toBe(2);
  });

  it('tracks parcel lifecycle, records history, links payment, and blocks double delivery', async () => {
    const { customerRepo, parcelRepo, paymentRepo, payments } = makeParcelCustomerStore();
    const customerService = new CustomerService(customerRepo);
    const paymentService = new PaymentService(paymentRepo);
    const parcelService = new ParcelService(parcelRepo, paymentService);

    const customer = await customerService.createCustomer(emp1, {
      fullName: 'Malika Toshmatova',
      phone: '+998911112233',
    });

    const parcel = await parcelService.createParcel(emp1, {
      trackingNumber: 'ue-998877',
      customerId: customer.id,
      parcelAmount: '200000',
      amountDue: '220000',
      arrivedNow: true,
    });
    expect(parcel.trackingNumber).toBe('UE-998877');
    expect(parcel.status).toBe('ARRIVED_AT_BRANCH');

    await parcelService.updateStatus(emp1, parcel.id, 'CUSTOMER_NOTIFIED', 'SMS yuborildi');

    const delivered = await parcelService.deliverParcel(emp1, {
      parcelId: parcel.id,
      payment: {
        amount: '220000',
        method: 'CASH',
        category: 'PARCEL_COD',
      },
    });

    expect(delivered.status).toBe('DELIVERED');
    expect(delivered.paymentStatus).toBe('PAID');
    expect(delivered.amountPaid.toFixed(2)).toBe('220000.00');
    expect(payments).toHaveLength(1);
    expect(payments[0]!.parcelId).toBe(parcel.id);

    // Double delivery must fail
    await expect(
      parcelService.deliverParcel(emp1, { parcelId: parcel.id })
    ).rejects.toThrow(/INVALID_OPERATION/);

    const history = await parcelService.getParcelHistory(emp1, parcel.id);
    expect(history.map((h) => h.toStatus)).toEqual([
      'ARRIVED_AT_BRANCH',
      'CUSTOMER_NOTIFIED',
      'DELIVERED',
    ]);
  });
});

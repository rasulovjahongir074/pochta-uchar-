import { AuthUser } from '../../types/bot';
import { formatUzs, toDecimal, ZERO } from '../../accounting/calculations/money';
import { ParcelDTO, ParcelRepository } from '../../modules/parcels/parcel.service';

export interface ParcelAiAnalysis {
  staleParcels: ParcelDTO[];
  unpaidParcels: ParcelDTO[];
  notificationListText: string;
}

export class ParcelAiService {
  constructor(private readonly parcelRepo: ParcelRepository) {}

  async analyzeParcels(
    actor: AuthUser,
    options?: { staleDays?: number; now?: Date }
  ): Promise<ParcelAiAnalysis> {
    const staleDays = options?.staleDays ?? 3;
    const now = options?.now ?? new Date();
    const cutoff = new Date(now.getTime() - staleDays * 24 * 60 * 60 * 1000);

    const all = await this.parcelRepo.listByBranch(actor.branchId);

    const staleParcels = all.filter((p) => {
      if (p.status === 'DELIVERED' || p.status === 'RETURNED') return false;
      const refDate = p.arrivedAt ?? p.createdAt;
      return refDate.getTime() <= cutoff.getTime();
    });

    const unpaidParcels = all.filter((p) => {
      if (p.status === 'RETURNED') return false;
      return (
        (p.paymentStatus === 'UNPAID' || p.paymentStatus === 'PARTIAL') &&
        toDecimal(p.amountDue).gt(toDecimal(p.amountPaid))
      );
    });

    const lines: string[] = [];
    if (staleParcels.length === 0 && unpaidParcels.length === 0) {
      lines.push('📦 Uzoq turib qolgan yoki to‘lanmagan posilkalar topilmadi.');
    } else {
      if (staleParcels.length > 0) {
        lines.push(`⏳ *${staleDays}+ kun turib qolgan posilkalar (${staleParcels.length} ta):*`);
        for (const p of staleParcels.slice(0, 10)) {
          lines.push(`• ${p.trackingNumber} — ${p.customerName} (${p.customerPhone})`);
        }
      }
      if (unpaidParcels.length > 0) {
        lines.push(`\n💳 *To‘lanmagan posilkalar (${unpaidParcels.length} ta):*`);
        for (const p of unpaidParcels.slice(0, 10)) {
          const remaining = toDecimal(p.amountDue).minus(toDecimal(p.amountPaid));
          if (remaining.gt(ZERO)) {
            lines.push(
              `• ${p.trackingNumber} — ${p.customerName}: ${formatUzs(remaining)} qoldiq`
            );
          }
        }
      }
    }

    return {
      staleParcels,
      unpaidParcels,
      notificationListText: lines.join('\n'),
    };
  }
}

import { AuthUser } from '../../types/bot';
import { formatUzs, ZERO } from '../../accounting/calculations/money';
import { ReportService } from '../../modules/reports/report.service';
import { ExpenseRepository } from '../../modules/expenses/expense.service';
import { ParcelAiService } from '../parcel/parcel-ai.service';

export interface AlertItem {
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  code: string;
  message: string;
}

export class AlertAiService {
  constructor(
    private readonly reportService: ReportService,
    private readonly expenseRepo: ExpenseRepository,
    private readonly parcelAiService: ParcelAiService
  ) {}

  async checkAlerts(actor: AuthUser): Promise<AlertItem[]> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Alert AI faqat administrator uchun.');
    }

    const alerts: AlertItem[] = [];
    const [dailyReport, branchExpenses, parcelAnalysis] = await Promise.all([
      this.reportService.generateReport(actor, 'DAILY'),
      this.expenseRepo.listBranchExpenses(actor.branchId),
      this.parcelAiService.analyzeParcels(actor),
    ]);

    if (dailyReport.closings.shortageTotal.gt(ZERO)) {
      alerts.push({
        severity: 'HIGH',
        code: 'CASH_SHORTAGE',
        message: `Bugungi yopilishlarda kamomad bor: ${formatUzs(dailyReport.closings.shortageTotal)}`,
      });
    }

    if (dailyReport.closings.surplusTotal.gt(ZERO)) {
      alerts.push({
        severity: 'MEDIUM',
        code: 'CASH_SURPLUS',
        message: `Bugungi yopilishlarda ortiqcha pul bor: ${formatUzs(dailyReport.closings.surplusTotal)}`,
      });
    }

    const pendingExpenses = branchExpenses.filter((e) => e.approvalStatus === 'PENDING');
    if (pendingExpenses.length > 0) {
      alerts.push({
        severity: 'MEDIUM',
        code: 'UNAPPROVED_EXPENSES',
        message: `${pendingExpenses.length} ta tasdiqlanmagan xarajat mavjud.`,
      });
    }

    if (dailyReport.click.unreconciledCount > 0) {
      alerts.push({
        severity: 'MEDIUM',
        code: 'UNRECONCILED_CLICK',
        message: `${dailyReport.click.unreconciledCount} ta Click to‘lovi bank hisoboti bilan solishtirilmagan.`,
      });
    }

    if (parcelAnalysis.staleParcels.length > 0) {
      alerts.push({
        severity: 'LOW',
        code: 'STALE_PARCELS',
        message: `${parcelAnalysis.staleParcels.length} ta posilka 3 kundan ortiq filialda turib qolgan.`,
      });
    }

    return alerts;
  }
}

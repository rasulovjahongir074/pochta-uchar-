import { Api } from 'grammy';
import { AuthUser } from '../../types/bot';
import { CashService } from '../cash/cash.service';
import { UserService } from '../users/user.service';
import { formatUzs } from '../../accounting/calculations/money';
import { getDayRange } from '../../accounting/closing/daily-closing.service';
import { getLogger } from '../../utils/logger';

export async function notifyCashBalanceUpdate(params: {
  api: Api;
  actor: AuthUser;
  userService: UserService;
  cashService: CashService;
  actionLabel: string;
  cashAccountId?: string;
}): Promise<string> {
  const { api, actor, userService, cashService, actionLabel, cashAccountId } = params;

  try {
    const account = cashAccountId
      ? { id: cashAccountId }
      : await cashService.getOrCreateEmployeeCashAccount(actor);

    const { account: accInfo, balance } = await cashService.getAccountBalanceSummary(
      actor,
      account.id,
      getDayRange(new Date())
    );

    const netCashRevenue = balance.cashRevenue.minus(balance.refundsOut);
    const inflows = balance.cashInflows.plus(balance.transfersIn);
    const summaryLines = [
      `💰 *KASSADA BO‘LISHI KERAK: ${formatUzs(balance.expectedBalance)}*`,
      `━━━━━━━━━━━━━━━━━━`,
      `👤 Xodim: *${actor.fullName}*`,
      `📌 Amal: ${actionLabel}`,
      `• Naqd tushum: ${formatUzs(netCashRevenue)}`,
      ...(inflows.gt(0) ? [`• Kirimlar: ${formatUzs(inflows)}`] : []),
      ...(balance.cashExpenses.gt(0) ? [`• Xarajatlar: -${formatUzs(balance.cashExpenses)}`] : []),
      ...(balance.transfersOut.gt(0) ? [`• O‘tkazmalar: -${formatUzs(balance.transfersOut)}`] : []),
    ];

    const bossMessage = summaryLines.join('\n');

    // Send notifications to admins in background so the employee gets an instant reply
    void (async () => {
      try {
        const branchUsers = await userService.listBranchUsers({
          ...actor,
          role: 'ADMIN',
        });

        await Promise.allSettled(
          branchUsers
            .filter(
              (u) => u.role === 'ADMIN' && u.isActive && u.telegramId !== actor.telegramId
            )
            .map((u) =>
              api.sendMessage(u.telegramId.toString(), bossMessage, {
                parse_mode: 'Markdown',
              })
            )
        );
      } catch {
        // Non-fatal background notification error
      }
    })();

    return formatUzs(balance.expectedBalance);
  } catch (err) {
    getLogger().warn({ err }, 'Failed to compute/notify cash balance update');
    return '';
  }
}

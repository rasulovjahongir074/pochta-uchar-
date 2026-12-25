import { Composer, InlineKeyboard } from 'grammy';
import { BotContext } from '../../types/bot';
import { MENU_LABELS } from '../keyboards/main-menu';
import { CustomerService } from '../../modules/customers/customer.service';
import { ParcelService } from '../../modules/parcels/parcel.service';
import { formatUzs } from '../../accounting/calculations/money';
import {
  clearPendingStep,
  getPendingStep,
  setPendingStep,
} from '../scenes/conversation-state';

export interface ParcelCustomerHandlerDeps {
  customerService: CustomerService;
  parcelService: ParcelService;
}

function formatError(err: unknown): string {
  const msg = err instanceof Error ? err.message : 'Noma’lum xatolik yuz berdi.';
  return `❌ Xatolik: ${msg.replace(/^[A-Z_]+:\s*/, '')}`;
}

export function createParcelCustomerHandlers(
  deps: ParcelCustomerHandlerDeps
): Composer<BotContext> {
  const composer = new Composer<BotContext>();

  // 👤 Mijozlar
  composer.hears(MENU_LABELS.CUSTOMERS, async (ctx) => {
    const user = ctx.authUser!;
    const stats = await deps.customerService.getCustomerStats(user);

    const kb = new InlineKeyboard()
      .text('🔍 Telefon orqali topish', 'cust:CUSTOMER_SEARCH_PHONE')
      .text('➕ Yangi mijoz', 'cust:CUSTOMER_CREATE')
      .row()
      .text('📷 QR kod skanerlash', 'cust:CUSTOMER_QR_SCAN');

    await ctx.reply(
      `👤 *Mijozlar moduli*\n\n` +
        `• Jami mijozlar: ${stats.customerCount}\n` +
        `• Jami tashriflar: ${stats.visitCount}\n\n` +
        `Amalni tanlang:`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery(/^cust:(CUSTOMER_.+)$/, async (ctx) => {
    const action = ctx.match[1] as
      | 'CUSTOMER_SEARCH_PHONE'
      | 'CUSTOMER_CREATE'
      | 'CUSTOMER_QR_SCAN';
    setPendingStep(ctx.from.id, { action });
    await ctx.answerCallbackQuery();

    if (action === 'CUSTOMER_SEARCH_PHONE') {
      await ctx.reply('Mijoz telefon raqamini kiriting (masalan: `+998901234567`):', {
        parse_mode: 'Markdown',
      });
    } else if (action === 'CUSTOMER_CREATE') {
      await ctx.reply(
        'Mijoz telefon raqami va ismini kiriting (masalan: `+998901234567 Jasur Karimov`):',
        { parse_mode: 'Markdown' }
      );
    } else {
      await ctx.reply('Mijoz QR kodini kiriting (masalan: `UE-QR-A1B2C3D4`):', {
        parse_mode: 'Markdown',
      });
    }
  });

  composer.callbackQuery(/^visit:btn:(.+)$/, async (ctx) => {
    const user = ctx.authUser!;
    const customerId = ctx.match[1]!;
    try {
      const { visit } = await deps.customerService.recordVisit(user, {
        customerId,
        source: 'MANUAL_BUTTON',
      });
      await ctx.answerCallbackQuery({ text: 'Mijoz kelgani qayd etildi!' });
      await ctx.reply(
        `✅ Mijoz tashrifi qayd etildi!\n• Usul: Xodim tugmasi\n• Vaqt: ${visit.visitDate.toLocaleString()}`
      );
    } catch (err) {
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatError(err));
    }
  });

  // 📦 Posilkalar
  composer.hears(MENU_LABELS.PARCELS, async (ctx) => {
    const user = ctx.authUser!;
    const stats = await deps.parcelService.getParcelStats(user);

    const kb = new InlineKeyboard()
      .text('🔍 Tracking orqali topish', 'pcl:PARCEL_SEARCH_TRACKING')
      .text('➕ Yangi posilka', 'pcl:PARCEL_CREATE');

    await ctx.reply(
      `📦 *Posilkalar moduli*\n\n` +
        `• Jami posilkalar: ${stats.totalParcels}\n` +
        `• Jarayonda / Filialda: ${stats.pendingOrInBranch}\n` +
        `• Topshirilgan: ${stats.delivered}\n` +
        `• Qaytarilgan: ${stats.returned}\n\n` +
        `Amalni tanlang:`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery(/^pcl:(PARCEL_.+)$/, async (ctx) => {
    const action = ctx.match[1] as 'PARCEL_SEARCH_TRACKING' | 'PARCEL_CREATE';
    setPendingStep(ctx.from.id, { action });
    await ctx.answerCallbackQuery();

    if (action === 'PARCEL_SEARCH_TRACKING') {
      await ctx.reply('Posilka tracking raqamini kiriting (masalan: `UE123456`):', {
        parse_mode: 'Markdown',
      });
    } else {
      await ctx.reply(
        'Tracking, mijoz telefoni, posilka summasi va undiriladigan summani kiriting:\n' +
          'Masalan: `UE123456 +998901234567 150000 175000`',
        { parse_mode: 'Markdown' }
      );
    }
  });

  composer.callbackQuery(/^pcl_act:arrived:(.+)$/, async (ctx) => {
    const user = ctx.authUser!;
    const parcelId = ctx.match[1]!;
    try {
      const updated = await deps.parcelService.updateStatus(
        user,
        parcelId,
        'ARRIVED_AT_BRANCH',
        'Filialga keldi'
      );
      await ctx.answerCallbackQuery({ text: 'Holat yangilandi' });
      await ctx.reply(`✅ Posilka ${updated.trackingNumber} holati: *Filialga keldi*.`, {
        parse_mode: 'Markdown',
      });
    } catch (err) {
      await ctx.reply(formatError(err));
    }
  });

  composer.callbackQuery(/^pcl_act:deliver:(.+)$/, async (ctx) => {
    const user = ctx.authUser!;
    const parcelId = ctx.match[1]!;
    try {
      const updated = await deps.parcelService.deliverParcel(user, { parcelId });
      await ctx.answerCallbackQuery({ text: 'Topshirildi!' });
      await ctx.reply(`✅ Posilka ${updated.trackingNumber} mijozga topshirildi.`);
    } catch (err) {
      await ctx.reply(formatError(err));
    }
  });

  // Step input handler
  const PARCEL_CUSTOMER_ACTIONS = new Set([
    'CUSTOMER_SEARCH_PHONE',
    'CUSTOMER_CREATE',
    'CUSTOMER_QR_SCAN',
    'PARCEL_SEARCH_TRACKING',
    'PARCEL_CREATE',
  ]);

  composer.on('message:text', async (ctx, next) => {
    const step = getPendingStep(ctx.from.id);
    if (!step || !PARCEL_CUSTOMER_ACTIONS.has(step.action)) {
      await next();
      return;
    }

    const user = ctx.authUser!;
    const text = ctx.message.text.trim();

    try {
      if (step.action === 'CUSTOMER_SEARCH_PHONE') {
        const customer = await deps.customerService.findByPhone(user, text);
        clearPendingStep(ctx.from.id);

        if (!customer) {
          await ctx.reply('Bu telefon raqami bo‘yicha mijoz topilmadi.');
          return;
        }

        const parcels = await deps.parcelService.listCustomerParcels(user, customer.id);
        const visits = await deps.customerService.getCustomerVisits(user, customer.id);
        const kb = new InlineKeyboard().text('👋 Mijoz keldi', `visit:btn:${customer.id}`);

        await ctx.reply(
          `👤 *${customer.fullName}*\n` +
            `• Telefon: ${customer.phone}\n` +
            `• QR kod: \`${customer.qrCode}\`\n` +
            `• Posilkalar soni: ${parcels.length}\n` +
            `• Tashriflar soni: ${visits.length}`,
          { parse_mode: 'Markdown', reply_markup: kb }
        );
        return;
      }

      if (step.action === 'CUSTOMER_CREATE') {
        const [phone = '', ...nameParts] = text.split(/\s+/);
        const fullName = nameParts.join(' ');
        const customer = await deps.customerService.createCustomer(user, { phone, fullName });
        clearPendingStep(ctx.from.id);

        await ctx.reply(
          `✅ Yangi mijoz yaratildi!\n` +
            `• Ism: ${customer.fullName}\n` +
            `• Telefon: ${customer.phone}\n` +
            `• QR kod: \`${customer.qrCode}\``,
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (step.action === 'CUSTOMER_QR_SCAN') {
        const res = await deps.customerService.recordVisitByQr(user, text);
        clearPendingStep(ctx.from.id);
        await ctx.reply(
          res.isDuplicate
            ? `ℹ️ ${res.customer.fullName} uchun QR tashrif yaqinda allaqachon qayd etilgan (takroriy yozilmadi).`
            : `✅ QR orqali tashrif qayd etildi: *${res.customer.fullName}*`,
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (step.action === 'PARCEL_SEARCH_TRACKING') {
        const parcel = await deps.parcelService.findByTrackingNumber(user, text);
        clearPendingStep(ctx.from.id);

        if (!parcel) {
          await ctx.reply('Bu tracking raqami bo‘yicha posilka topilmadi.');
          return;
        }

        const kb = new InlineKeyboard()
          .text('📥 Filialga keldi', `pcl_act:arrived:${parcel.id}`)
          .text('📦 Topshirildi', `pcl_act:deliver:${parcel.id}`);

        await ctx.reply(
          `📦 *Posilka ${parcel.trackingNumber}*\n` +
            `• Mijoz: ${parcel.customerName} (${parcel.customerPhone})\n` +
            `• Holat: ${parcel.status}\n` +
            `• Posilka summasi: ${formatUzs(parcel.parcelAmount)}\n` +
            `• Undiriladigan summa: ${formatUzs(parcel.amountDue)}\n` +
            `• To‘langan: ${formatUzs(parcel.amountPaid)} (${parcel.paymentStatus})`,
          { parse_mode: 'Markdown', reply_markup: kb }
        );
        return;
      }

      if (step.action === 'PARCEL_CREATE') {
        const [trackingNumber = '', phone = '', parcelAmount = '', amountDue = ''] =
          text.split(/\s+/);
        const customer = await deps.customerService.findByPhone(user, phone);
        if (!customer) {
          throw new Error('NOT_FOUND: Avval ushbu telefon raqamli mijozni yarating.');
        }

        const parcel = await deps.parcelService.createParcel(user, {
          trackingNumber,
          customerId: customer.id,
          parcelAmount,
          amountDue,
          arrivedNow: true,
        });
        clearPendingStep(ctx.from.id);
        await ctx.reply(
          `✅ Posilka ro‘yxatga olindi!\n` +
            `• Tracking: ${parcel.trackingNumber}\n` +
            `• Mijoz: ${parcel.customerName}\n` +
            `• Undiriladigan summa: ${formatUzs(parcel.amountDue)}`
        );
        return;
      }
    } catch (err) {
      await ctx.reply(formatError(err));
      return;
    }

    await next();
  });

  return composer;
}

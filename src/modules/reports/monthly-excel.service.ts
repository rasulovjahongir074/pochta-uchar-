import ExcelJS from 'exceljs';
import { PrismaClient } from '@prisma/client';

export interface DailyExcelRow {
  day: number; // 1..31
  toshkentMagistral: number;
  viloyatMagistral: number;
  ichkiMagistralTaksi: number;
  dostavka: number;
  zakasSoni: number;
  prochiRasxod: number;
  qoshimchaRasxod: number;
  arenda: number;
  oylik: number;
  naqdTushum: number;
  clickTushum: number;
}

export interface MonthlyExcelInput {
  title: string;
  days: DailyExcelRow[];
}

const UZ_MONTHS = [
  'yanvar',
  'fevral',
  'mart',
  'aprel',
  'may',
  'iyun',
  'iyul',
  'avgust',
  'sentabr',
  'oktabr',
  'noyabr',
  'dekabr',
];

export function getTashkentMonthBounds(targetDate: Date = new Date()): {
  year: number;
  monthIndex: number; // 0..11
  monthName: string;
  daysInMonth: number;
  from: Date;
  to: Date;
} {
  const tashkentMs = targetDate.getTime() + 5 * 60 * 60 * 1000;
  const t = new Date(tashkentMs);
  const year = t.getUTCFullYear();
  const monthIndex = t.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const from = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0) - 5 * 60 * 60 * 1000);
  const to = new Date(
    Date.UTC(year, monthIndex, daysInMonth, 23, 59, 59, 999) - 5 * 60 * 60 * 1000
  );
  return {
    year,
    monthIndex,
    monthName: UZ_MONTHS[monthIndex] ?? 'oy',
    daysInMonth,
    from,
    to,
  };
}

export function getTashkentDayOfMonth(date: Date): number {
  const t = new Date(date.getTime() + 5 * 60 * 60 * 1000);
  return t.getUTCDate();
}

export function mapExpenseCategoryToExcelKey(
  category: string
): keyof Pick<
  DailyExcelRow,
  | 'toshkentMagistral'
  | 'viloyatMagistral'
  | 'ichkiMagistralTaksi'
  | 'dostavka'
  | 'prochiRasxod'
  | 'qoshimchaRasxod'
  | 'arenda'
  | 'oylik'
> {
  const c = category.toLowerCase().trim();
  if (c.includes('toshkent')) return 'toshkentMagistral';
  if (c.includes('viloyat')) return 'viloyatMagistral';
  if (c.includes('ichki') || c.includes('taksi') || c.includes('taxi')) {
    return 'ichkiMagistralTaksi';
  }
  if (c.includes('dostavka') || c.includes('yetkazib')) return 'dostavka';
  if (c.includes('qo‘shimcha') || c.includes('qoshimcha') || c.includes('kushimcha')) {
    return 'qoshimchaRasxod';
  }
  if (c.includes('arenda') || c.includes('ijara')) return 'arenda';
  if (c.includes('oylik') || c.includes('maosh')) return 'oylik';
  return 'prochiRasxod';
}

export async function buildMonthlyExcelBuffer(input: MonthlyExcelInput): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Oylik hisobot');

  // Row 1: Title
  sheet.mergeCells('A1:L1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = input.title;
  titleCell.font = { name: 'Arial', size: 14, bold: true, italic: true };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(1).height = 28;

  // Row 2: Yellow Header
  const headers = [
    'Kun',
    'Toshkent magistral',
    'Viloyat magistral',
    'Ichki magistral taksi',
    'Dostavka',
    'Zakas soni',
    'Prochi rasxod',
    'Qo‘shimcha rasxod',
    'Arenda',
    'Oylik',
    'Naqd tushum',
    'Click tushum',
  ];

  const headerRow = sheet.getRow(2);
  headerRow.height = 26;
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: 'Arial', size: 10, bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFFFFF00' },
    };
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
  });

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin' },
    left: { style: 'thin' },
    bottom: { style: 'thin' },
    right: { style: 'thin' },
  };

  const totals = {
    toshkentMagistral: 0,
    viloyatMagistral: 0,
    ichkiMagistralTaksi: 0,
    dostavka: 0,
    zakasSoni: 0,
    prochiRasxod: 0,
    qoshimchaRasxod: 0,
    arenda: 0,
    oylik: 0,
    naqdTushum: 0,
    clickTushum: 0,
  };

  const totalDays = input.days.length;
  input.days.forEach((d, idx) => {
    const row = sheet.getRow(3 + idx);
    row.height = 19;

    const dayCell = row.getCell(1);
    dayCell.value = d.day;
    dayCell.font = { name: 'Arial', size: 10, bold: true };
    dayCell.alignment = { horizontal: 'center', vertical: 'middle' };
    dayCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFFFFF00' },
    };
    dayCell.border = thinBorder;

    const vals = [
      d.toshkentMagistral,
      d.viloyatMagistral,
      d.ichkiMagistralTaksi,
      d.dostavka,
      d.zakasSoni,
      d.prochiRasxod,
      d.qoshimchaRasxod,
      d.arenda,
      d.oylik,
      d.naqdTushum,
      d.clickTushum,
    ];

    totals.toshkentMagistral += d.toshkentMagistral;
    totals.viloyatMagistral += d.viloyatMagistral;
    totals.ichkiMagistralTaksi += d.ichkiMagistralTaksi;
    totals.dostavka += d.dostavka;
    totals.zakasSoni += d.zakasSoni;
    totals.prochiRasxod += d.prochiRasxod;
    totals.qoshimchaRasxod += d.qoshimchaRasxod;
    totals.arenda += d.arenda;
    totals.oylik += d.oylik;
    totals.naqdTushum += d.naqdTushum;
    totals.clickTushum += d.clickTushum;

    vals.forEach((v, vIdx) => {
      const cell = row.getCell(vIdx + 2);
      cell.value = v > 0 ? v : null;
      cell.font = { name: 'Arial', size: 10, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.numFmt = '#,##0';
      cell.border = thinBorder;
    });
  });

  // Totals row
  const lastDataRow = 2 + totalDays;
  const totalRow = sheet.getRow(lastDataRow + 1);
  totalRow.height = 24;

  const labelCell = totalRow.getCell(1);
  labelCell.value = 'JAMI';
  labelCell.font = { name: 'Arial', size: 11, bold: true };
  labelCell.alignment = { horizontal: 'center', vertical: 'middle' };
  labelCell.border = thinBorder;

  const colLetters = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
  const totalVals = [
    totals.toshkentMagistral,
    totals.viloyatMagistral,
    totals.ichkiMagistralTaksi,
    totals.dostavka,
    totals.zakasSoni,
    totals.prochiRasxod,
    totals.qoshimchaRasxod,
    totals.arenda,
    totals.oylik,
    totals.naqdTushum,
    totals.clickTushum,
  ];

  colLetters.forEach((col, idx) => {
    const cell = totalRow.getCell(idx + 2);
    cell.value = {
      formula: `SUM(${col}3:${col}${lastDataRow})`,
      result: totalVals[idx] ?? 0,
    };
    cell.font = { name: 'Arial', size: 11, bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.numFmt = '#,##0';
    cell.border = thinBorder;
  });

  // Column widths
  const widths = [7, 18, 17, 20, 14, 12, 15, 18, 14, 14, 16, 16];
  widths.forEach((w, idx) => {
    sheet.getColumn(idx + 1).width = w;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function generateMonthlyExcelForBranch(params: {
  prisma: PrismaClient;
  branchId: string;
  branchName: string;
  targetDate?: Date;
}): Promise<{ buffer: Buffer; filename: string; title: string }> {
  const { year, monthIndex, monthName, daysInMonth, from, to } = getTashkentMonthBounds(
    params.targetDate
  );

  const [expenses, parcels, payments] = await Promise.all([
    params.prisma.expense.findMany({
      where: {
        branchId: params.branchId,
        approvalStatus: { not: 'REJECTED' },
        expenseDate: { gte: from, lte: to },
      },
      select: { category: true, amount: true, expenseDate: true },
    }),
    params.prisma.parcelRecord.findMany({
      where: {
        branchId: params.branchId,
        status: { notIn: ['CANCELLED', 'DRAFT'] },
        createdAt: { gte: from, lte: to },
      },
      select: { createdAt: true },
    }),
    params.prisma.payment.findMany({
      where: {
        branchId: params.branchId,
        status: { notIn: ['CANCELLED', 'REFUNDED'] },
        paidAt: { gte: from, lte: to },
      },
      select: { method: true, amount: true, paidAt: true },
    }),
  ]);

  const dayMap = new Map<number, DailyExcelRow>();
  for (let d = 1; d <= 31; d++) {
    dayMap.set(d, {
      day: d,
      toshkentMagistral: 0,
      viloyatMagistral: 0,
      ichkiMagistralTaksi: 0,
      dostavka: 0,
      zakasSoni: 0,
      prochiRasxod: 0,
      qoshimchaRasxod: 0,
      arenda: 0,
      oylik: 0,
      naqdTushum: 0,
      clickTushum: 0,
    });
  }

  for (const ex of expenses) {
    const day = getTashkentDayOfMonth(ex.expenseDate);
    const row = dayMap.get(day);
    if (!row) continue;
    const key = mapExpenseCategoryToExcelKey(ex.category);
    row[key] += Number(ex.amount);
  }

  for (const p of parcels) {
    const day = getTashkentDayOfMonth(p.createdAt);
    const row = dayMap.get(day);
    if (!row) continue;
    row.zakasSoni += 1;
  }

  for (const pay of payments) {
    const day = getTashkentDayOfMonth(pay.paidAt);
    const row = dayMap.get(day);
    if (!row) continue;
    if (pay.method === 'CASH') row.naqdTushum += Number(pay.amount);
    else if (pay.method === 'CLICK') row.clickTushum += Number(pay.amount);
  }

  const days = Array.from(dayMap.values()).slice(0, Math.max(daysInMonth, 31));
  const title = `${params.branchName} — ${monthName} ${year} oyi hisoboti`;
  const buffer = await buildMonthlyExcelBuffer({ title, days });
  const monthStr = String(monthIndex + 1).padStart(2, '0');
  return {
    buffer,
    filename: `uchar-express-${year}-${monthStr}.xlsx`,
    title,
  };
}

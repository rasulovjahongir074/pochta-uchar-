import { Api } from 'grammy';
import { getPrismaClient } from '../../database/prisma';
import { getDayRange } from '../../accounting/closing/daily-closing.service';
import { getLogger } from '../../utils/logger';

function formatUzPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 9) return `+998${digits}`;
  if (digits.length === 12 && digits.startsWith('998')) return `+${digits}`;
  return raw;
}

export async function sendDailyPhonesToArchiveGroup(params: {
  api: Api;
  branchId: string;
  date?: Date;
}): Promise<{ sent: boolean; count: number; reason?: string }> {
  const prisma = getPrismaClient();
  const branch = await prisma.branch.findUnique({
    where: { id: params.branchId },
    select: { archiveGroupId: true, name: true },
  });

  if (!branch?.archiveGroupId) {
    return { sent: false, count: 0, reason: 'Arxiv guruh ulanmagan' };
  }

  const targetDate = params.date ?? new Date();
  const { from, to } = getDayRange(targetDate);
  const dateLabel = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tashkent',
  }).format(targetDate);

  const records = await prisma.parcelRecord.findMany({
    where: {
      branchId: params.branchId,
      status: { notIn: ['CANCELLED', 'DRAFT'] },
      recipientPhone: { not: null },
      createdAt: { gte: from, lte: to },
    },
    select: {
      parcelCode: true,
      recipientName: true,
      recipientPhone: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  if (records.length === 0) {
    return { sent: false, count: 0, reason: 'Bugun saqlangan telefon raqamlar topilmadi' };
  }

  const lines = records.map((r, idx) => {
    const phone = formatUzPhone(r.recipientPhone!);
    const namePart = r.recipientName ? ` (${r.recipientName})` : '';
    return `${idx + 1}. ${phone} — #${r.parcelCode}${namePart}`;
  });

  const chunkSize = 50;
  for (let i = 0; i < lines.length; i += chunkSize) {
    const chunk = lines.slice(i, i + chunkSize);
    const header =
      i === 0
        ? `📞 *BUGUNGI QABUL QILUVCHILAR TELEFONLARI (${dateLabel})*\nJami: *${records.length} ta*\n\n`
        : `📞 *Davomi (${dateLabel}):*\n\n`;
    await params.api.sendMessage(branch.archiveGroupId, `${header}${chunk.join('\n')}`, {
      parse_mode: 'Markdown',
    });
  }

  return { sent: true, count: records.length };
}

export async function getBranchArchiveGroup(branchId: string): Promise<string | null> {
  try {
    const branch = await getPrismaClient().branch.findUnique({
      where: { id: branchId },
      select: { archiveGroupId: true },
    });
    return branch?.archiveGroupId ?? null;
  } catch {
    return null;
  }
}

export async function setBranchArchiveGroup(
  branchId: string,
  chatId: string | null
): Promise<void> {
  await getPrismaClient().branch.update({
    where: { id: branchId },
    data: { archiveGroupId: chatId },
  });
}

export function sendPhotoToArchiveGroup(params: {
  api: Api;
  branchId: string;
  photoFileId: string;
  caption: string;
}): void {
  const { api, branchId, photoFileId, caption } = params;
  void (async () => {
    try {
      const groupId = await getBranchArchiveGroup(branchId);
      if (!groupId) return;
      await api.sendPhoto(groupId, photoFileId, {
        caption,
        parse_mode: 'Markdown',
      });
    } catch (err) {
      getLogger().warn({ err, branchId }, 'Failed to forward photo to archive group');
    }
  })();
}

import { Api } from 'grammy';
import { getPrismaClient } from '../../database/prisma';
import { getLogger } from '../../utils/logger';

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

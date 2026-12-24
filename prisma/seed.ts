import { PrismaClient, RoleCode } from '@prisma/client';
import dotenv from 'dotenv';

dotenv.config();

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const adminRole = await prisma.role.upsert({
    where: { code: RoleCode.ADMIN },
    update: {},
    create: {
      code: RoleCode.ADMIN,
      name: 'Administrator',
      description: 'Filial rahbari — barcha modullar va hisobotlarga to‘liq ruxsat',
    },
  });

  await prisma.role.upsert({
    where: { code: RoleCode.EMPLOYEE },
    update: {},
    create: {
      code: RoleCode.EMPLOYEE,
      name: 'Xodim',
      description: 'Filial xodimi — kassa, posilka, mijoz va kunlik yopilish',
    },
  });

  const branchName = process.env.DEFAULT_BRANCH_NAME || 'UCHAR EXPRESS Asosiy Filial';
  const branch = await prisma.branch.upsert({
    where: { name: branchName },
    update: {},
    create: {
      name: branchName,
    },
  });

  await prisma.cashAccount.upsert({
    where: {
      branchId_name: {
        branchId: branch.id,
        name: 'Filial umumiy kassasi',
      },
    },
    update: {},
    create: {
      branchId: branch.id,
      name: 'Filial umumiy kassasi',
      type: 'BRANCH_MAIN_CASH',
    },
  });

  await prisma.companyAccount.upsert({
    where: {
      branchId_name: {
        branchId: branch.id,
        name: 'Click Kompaniya Hisobi',
      },
    },
    update: {},
    create: {
      branchId: branch.id,
      name: 'Click Kompaniya Hisobi',
      provider: 'CLICK',
    },
  });

  const adminIds = (process.env.ADMIN_TELEGRAM_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^\d+$/.test(id));

  for (const idStr of adminIds) {
    const telegramId = BigInt(idStr);
    await prisma.user.upsert({
      where: { telegramId },
      update: { roleId: adminRole.id, branchId: branch.id, isActive: true },
      create: {
        telegramId,
        fullName: `Administrator (${idStr})`,
        roleId: adminRole.id,
        branchId: branch.id,
        isActive: true,
      },
    });
  }

  console.log('Seed muvaffaqiyatli yakunlandi.');
}

main()
  .catch((err) => {
    console.error('Seed xatoligi:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

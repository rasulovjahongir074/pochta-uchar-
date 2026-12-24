# UCHAR EXPRESS AI

UCHAR EXPRESS pochta filialining kundalik faoliyatini avtomatlashtirish, naqd va Click pul oqimini ajratib nazorat qilish, xodimlar kassasini yuritish, posilkalar va mijozlarni boshqarish hamda kunlik moliyaviy tafovutlarni aniqlash uchun yaratilgan production'ga tayyor modular monolith tizim.

## Texnologiyalar
- **Runtime & Til**: Node.js + TypeScript (`strict: true`)
- **Telegram Bot**: grammY
- **Database & ORM**: PostgreSQL + Prisma (`Decimal(18, 2)` pul aniqligi bilan)
- **Validatsiya**: Zod
- **Logging**: Pino (maxfiy kalitlar redaksiyasi bilan)
- **Testlar**: Vitest
- **AI**: OpenAI API (faqat o‘qish va tahlil uchun)

## Loyiha tuzilmasi
```text
src/
  bot/            # grammY bot, middleware'lar (auth, RBAC, rate-limit), menyular va handlerlar
  modules/        # users, customers, parcels, payments, expenses, cash, reports
  accounting/     # Decimal hisob-kitoblar, Click reconciliation, kunlik yopilish
  ai/             # Finance AI, Director AI, Receipt OCR, Parcel AI, Alert AI
  database/       # Prisma client va DB sog'liq tekshiruvi
  config/         # Zod .env validatsiyasi
  server/         # /health HTTP endpoint
prisma/           # schema.prisma va seed.ts
tests/            # Vitest unit va integratsiya testlari
docs/             # Arxitektura, xavfsizlik, deployment va foydalanuvchi qo'llanmalari
```

## O‘rnatish va ishga tushirish

1. Paketlarni o‘rnating:
   ```bash
   npm install
   ```
2. `.env.example` dan `.env` yarating va qiymatlarni kiriting:
   ```bash
   cp .env.example .env
   ```
3. Prisma client va migratsiyalarni bajaring:
   ```bash
   npx prisma generate
   npx prisma migrate dev --name init
   npm run prisma:seed
   ```
4. Ishga tushirish:
   ```bash
   # Development
   npm run dev

   # Production build & start
   npm run build
   npm start
   ```

## Tekshiruv va testlar
```bash
npx prisma validate
npm run typecheck
npm test
```

## Hujjatlar
- [Arxitektura](docs/architecture.md)
- [Deployment qo‘llanmasi](docs/deployment-guide.md)
- [Administrator qo‘llanmasi](docs/admin-guide.md)
- [Xodimlar qo‘llanmasi](docs/employee-guide.md)
- [Xavfsizlik auditi](docs/security-audit.md)
- [Backup strategiyasi](docs/backup-strategy.md)

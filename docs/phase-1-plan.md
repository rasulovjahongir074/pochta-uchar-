# PHASE 1 — FOUNDATION TEXNIK REJASI

## Maqsad
Keyingi barcha modullar (kassa, to‘lovlar, posilkalar, hisobotlar, AI) uchun barqaror, xavfsiz va testlangan poydevor yaratish.

## Bajariladigan ishlar
1. **Loyiha sozlamalari**: Node.js + TypeScript (`strict: true`), `vitest`, `eslint`/`tsc`, `.gitignore`, `.env.example`.
2. **Environment validatsiyasi**: `src/config/env.ts` da Zod sxemasi orqali barcha majburiy o‘zgaruvchilarni tekshirish.
3. **Logging**: `src/utils/logger.ts` da Pino logger + maxfiy ma’lumotlarni redaksiya qilish.
4. **Database & Prisma**: `prisma/schema.prisma` da barcha 21 ta model (`Decimal(18, 2)` bilan), `prisma/seed.ts` boshlang‘ich rollar/filial/admin uchun, `src/database/prisma.ts`.
5. **Telegram Auth & RBAC**: `UserService`, `createAuthMiddleware`, `requireRole`, `RateLimiter`.
6. **Bot interfeysi**: O‘zbek tilidagi rolga bog‘liq asosiy menyu (`ADMIN` va `EMPLOYEE`), `/start`, `/me`, `/help`.
7. **Health check**: `/health` HTTP endpoint (`200 ok` / `503 degraded`).
8. **Testlar**: Env validatsiya, Auth/RBAC, Rate limiter, Menyu va Health endpoint testlari.

## Qabul qilish mezonlari
- `npx prisma validate` xatosiz o‘tadi.
- `npx tsc --noEmit` xatosiz o‘tadi.
- `npm test` barcha testlarni yashil (pass) natija bilan yakunlaydi.

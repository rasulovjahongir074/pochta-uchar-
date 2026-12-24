# UCHAR EXPRESS AI — Arxitektura Hujjati

## 1. Arxitektura yondashuvi
Tizim **Modular Monolith** arxitekturasida qurilgan. Har bir biznes sohasi alohida modul sifatida ajratilgan, lekin yagona Node.js + TypeScript ilovasi va yagona PostgreSQL bazasi orqali ishlaydi.

### Papkalar tuzilmasi
- `src/bot/` — grammY bot interfeysi, middleware’lar (auth, RBAC, rate-limit), klaviaturalar va handlerlar.
- `src/modules/` — biznes modullari (`users`, `customers`, `parcels`, `payments`, `expenses`, `cash`, `reports`, `notifications`).
- `src/accounting/` — sof matematik hisob-kitoblar, reconciliation va kunlik yopilish logikasi.
- `src/ai/` — OpenAI API asosidagi yordamchi modullar (faqat o‘qish va tavsiya berish uchun; bazani o‘zgartirmaydi).
- `src/database/` — Prisma client va DB sog‘lig‘ini tekshirish.
- `src/config/` — Zod orqali `.env` validatsiyasi.
- `src/server/` — Render/hosting uchun `/health` HTTP endpoint.

## 2. Moliyaviy yaxlitlik qoidalari
1. Barcha pul qiymatlari `Decimal(18, 2)` turida saqlanadi (floating-point ishlatilmaydi).
2. Moliyaviy yozuvlar o‘chirilmaydi (`onDelete: Restrict`); xatolar `REVERSED` / `CORRECTION` operatsiyasi orqali tuzatiladi.
3. Click to‘lovlari faqat `CompanyAccount` / `ClickTransaction` orqali yuradi va hech qachon xodimning naqd kassasiga qo‘shilmaydi.
4. Posilka COD summasi (`PARCEL_COD`) va filial xizmat daromadi (`DELIVERY_FEE`, `SERVICE_FEE`, `COMMISSION`) alohida kategoriyalarda saqlanadi.
5. Pul o‘tkazmalari yagona `transferRef` orqali bog‘lanadi; `idempotencyKey` takroriy yozishni oldini oladi.

## 3. Xavfsizlik modeli
- Har bir Telegram so‘rov `telegramId` orqali tekshiriladi; ro‘yxatda bo‘lmagan yoki faol bo‘lmagan foydalanuvchilar rad etiladi.
- `ADMIN` va `EMPLOYEE` rollari uchun RBAC middleware va servis darajasida tekshiruv mavjud.
- Rate limiting har bir foydalanuvchi uchun so‘rovlar sonini cheklaydi.
- Pino logger maxfiy kalitlarni (`BOT_TOKEN`, `DATABASE_URL`, `OPENAI_API_KEY`) avtomatik ravishda `[REDACTED]` qiladi.

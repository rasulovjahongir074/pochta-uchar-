# Xavfsizlik Auditi (UCHAR EXPRESS AI)

## Tekshirilgan nazorat nuqtalari
1. **Telegram ID Autentifikatsiya**: [auth.ts](file:///c:/Users/user/Desktop/Uchar%20express_boti/src/bot/middlewares/auth.ts) har bir update'da `ctx.from.id` ni baza bilan tekshiradi; ro‘yxatda yo‘q yoki `isActive: false` foydalanuvchilar rad etiladi.
2. **Role-Based Access Control (RBAC)**: [rbac.ts](file:///c:/Users/user/Desktop/Uchar%20express_boti/src/bot/middlewares/rbac.ts) va servis metodlari (`UserService`, `CashService`, `ExpenseService`, `DailyClosingService`, `PaymentService`, `FinanceAiService`, `DirectorAiService`, `AlertAiService`) `ADMIN` huquqlarini majburiy tekshiradi.
3. **Input Validation**: `.env` ([env.ts](file:///c:/Users/user/Desktop/Uchar%20express_boti/src/config/env.ts)) va OCR javoblari ([receipt-ocr.service.ts](file:///c:/Users/user/Desktop/Uchar%20express_boti/src/ai/receipt/receipt-ocr.service.ts)) Zod bilan tekshiriladi; barcha pul qiymatlari `assertPositiveAmount` / `assertNonNegativeAmount` orqali filtrlanadi.
4. **SQL Injection himoyasi**: Barcha baza so‘rovlari Prisma ORM parametrlangan so‘rovlari orqali bajariladi.
5. **Moliyaviy yaxlitlik**:
   - Barcha pul ustunlari `Decimal(18, 2)`.
   - `onDelete: Restrict` — moliyaviy yozuvlar o‘chirilmaydi.
   - `idempotencyKey` va `transferRef` takroriy operatsiyalarni bloklaydi.
6. **Rate Limiting**: [rate-limit.ts](file:///c:/Users/user/Desktop/Uchar%20express_boti/src/bot/middlewares/rate-limit.ts) har bir foydalanuvchi uchun so‘rovlar sonini cheklaydi.
7. **Secrets & Logging**: `.env` `.gitignore` ga kiritilgan; [logger.ts](file:///c:/Users/user/Desktop/Uchar%20express_boti/src/utils/logger.ts) maxfiy kalitlarni `[REDACTED]` qiladi.
8. **AI Xavfsizligi**: AI modullari bazaga moliyaviy yozuv kiritmaydi va o‘zgartirmaydi.

# Administrator Qo‘llanmasi (UCHAR EXPRESS AI)

## 1. Tizimga kirish
- Telegram botga `/start` yuboring.
- Sizning Telegram ID ingiz `.env` dagi `ADMIN_TELEGRAM_IDS` orqali yoki baza orqali `ADMIN` sifatida ro‘yxatdan o‘tgan bo‘lishi kerak.

## 2. Asosiy imkoniyatlar
- **💵 Kassam**: Filial umumiy kassasi va barcha xodimlarning alohida naqd kassalari qoldig‘ini ko‘rish.
- **💰 To‘lovlar**: Naqd va Click to‘lovlarini alohida kuzatish; posilka COD summasi filial xizmat daromadidan alohida ko‘rsatiladi.
- **🧾 Xarajatlar**: Xodimlarning shaxsiy mablag‘idan qilgan xarajatlarini tasdiqlash va qaytarilganda (`reimburse`) kassadan chiqim qilish.
- **🕒 Kun yakuni**: Har bir xodimning kunlik yopilish hisobotini ko‘rish, kamomad/ortiqcha pul izohlarini tekshirish va tasdiqlash (`APPROVED` / `REJECTED`).
- **📊 Hisobotlar**: Bugungi, haftalik va oylik hisobotlarni ko‘rish hamda Excel uchun `.csv` formatda yuklab olish.
- **🤖 AI yordamchi**:
  - *Finance AI*: kamomad sabablari va tafovutlar tahlili.
  - *Director AI*: oddiy tilda savol berish (*"Bugun qancha pul tushdi?"*).
  - *Parcel AI*: 3+ kun turib qolgan va to‘lanmagan posilkalar ro‘yxati.
  - *Alert AI*: tezkor ogohlantirishlar.

## 3. Muhim qoida
Yopilgan kunlik hisobotlar xodimlar tomonidan o‘zgartirilmaydi. Zarur tuzatishlar faqat administrator tomonidan alohida tuzatish operatsiyasi sifatida kiritiladi va `AuditLog` da saqlanadi.

# Deployment Qo‘llanmasi (Supabase PostgreSQL + Render)

## 1. Ma’lumotlar bazasi (Supabase PostgreSQL)
1. Supabase'da yangi PostgreSQL loyihasi yarating.
2. `Settings -> Database -> Connection string` bo‘limidan **URI** ni oling (`DATABASE_URL`).
3. Supabase'da kunlik avtomatik zaxira nusxalarni (Daily Backups) yoqing.

## 2. Hosting (Render Web Service)
1. Repository'ni Render'ga ulang (**New -> Web Service**).
2. Sozlamalar:
   - **Environment**: Node
   - **Build Command**: `npm install && npx prisma generate && npm run build`
   - **Start Command**: `npx prisma migrate deploy && npm start`
   - **Health Check Path**: `/health`
3. Render **Environment Variables** bo‘limiga quyidagilarni kiriting:
   - `NODE_ENV=production`
   - `PORT=3000` (yoki Render bergan port)
   - `LOG_LEVEL=info`
   - `BOT_TOKEN=<BotFather tokeni>`
   - `ADMIN_TELEGRAM_IDS=<Administrator Telegram ID lari>`
   - `DATABASE_URL=<Supabase PostgreSQL URI>`
   - `RATE_LIMIT_MAX=30`
   - `RATE_LIMIT_WINDOW_MS=60000`
   - `OPENAI_API_KEY=<Ixtiyoriy: Phase 5 AI uchun>`

## 3. Dastlabki seed (Bir marta)
Deploy bo‘lgandan keyin Render Shell orqali boshlang‘ich rollar, filial va birinchi administratorni yarating:
```bash
npm run prisma:seed
```

## 4. Monitoring
- `/health` endpointi HTTP `200` (`status: "ok", database: "connected"`) qaytaradi.
- Agar baza uzilsa, HTTP `503` (`status: "degraded"`) qaytadi va Render avtomatik ogohlantiradi.
- Barcha xatoliklar Pino JSON formatida stdout'ga yoziladi.

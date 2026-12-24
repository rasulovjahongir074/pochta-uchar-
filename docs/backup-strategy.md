# Database Backup Strategiyasi

## 1. Avtomatik kunlik zaxira nusxa (Supabase / Managed PostgreSQL)
- Supabase PostgreSQL kunlik avtomatik zaxira nusxalarini (Point-in-Time Recovery / Daily Backups) yoqish tavsiya etiladi.
- Kamida 7–30 kunlik saqlash muddati (retention) tanlanadi.

## 2. Qo‘lda / CI orqali eksport (`pg_dump`)
Muhim yangilanishlar yoki migratsiyalardan oldin zaxira olish:
```bash
pg_dump "$DIRECT_URL" --format=custom --no-owner --file="backup_$(date +%Y%m%d_%H%M%S).dump"
```

## 3. Tiklash (Restore) tartibi
```bash
pg_restore --dbname="$DIRECT_URL" --clean --if-exists backup_YYYYMMDD_HHMMSS.dump
```

## 4. Xavfsizlik talablari
- Zaxira fayllari shifrlangan joyda saqlanishi kerak.
- Zaxira nusxalar GitHub repository'ga yuklanmaydi.
- Har oyda kamida 1 marta test muhitida tiklash sinovi (restore drill) o‘tkaziladi.

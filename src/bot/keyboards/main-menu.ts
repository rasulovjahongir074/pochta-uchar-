import { Keyboard } from 'grammy';
import { RoleName } from '../../types/bot';

export const MENU_LABELS = {
  NEW_PARCEL_RECORD: '📦 Yangi zakas qo‘shish',
  PARCELS: '📦 Posilkalar',
  CUSTOMERS: '👤 Mijozlar',
  PAYMENTS: '💰 To‘lovlar',
  MY_CASH: '💵 Kassam',
  EXPENSES: '🧾 Xarajatlar',
  TRANSFERS: "🔄 Pul o'tkazmalari",
  REPORTS: '📊 Hisobotlar',
  DAILY_CLOSING: '🕒 Kun yakuni',
  AI_ASSISTANT: '🤖 AI yordamchi',
  SETTINGS: '⚙️ Sozlamalar',
} as const;

export function getMenuRowsForRole(role: RoleName): string[][] {
  if (role === 'ADMIN') {
    return [
      [MENU_LABELS.NEW_PARCEL_RECORD],
      [MENU_LABELS.PAYMENTS, MENU_LABELS.MY_CASH],
      [MENU_LABELS.EXPENSES, MENU_LABELS.TRANSFERS],
      [MENU_LABELS.REPORTS, MENU_LABELS.DAILY_CLOSING],
      [MENU_LABELS.AI_ASSISTANT, MENU_LABELS.SETTINGS],
    ];
  }

  return [
    [MENU_LABELS.NEW_PARCEL_RECORD],
    [MENU_LABELS.PAYMENTS, MENU_LABELS.MY_CASH],
    [MENU_LABELS.EXPENSES, MENU_LABELS.TRANSFERS],
    [MENU_LABELS.REPORTS, MENU_LABELS.DAILY_CLOSING],
  ];
}

export function isMainMenuLabel(text: string): boolean {
  return (Object.values(MENU_LABELS) as string[]).includes(text);
}

export function buildMainMenuKeyboard(role: RoleName): Keyboard {
  const keyboard = new Keyboard();
  const rows = getMenuRowsForRole(role);

  for (const row of rows) {
    for (const label of row) {
      keyboard.text(label);
    }
    keyboard.row();
  }

  return keyboard.resized();
}

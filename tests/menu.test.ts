import { describe, expect, it } from 'vitest';
import { getMenuRowsForRole, MENU_LABELS } from '../src/bot/keyboards/main-menu';

describe('Role-based Main Menu', () => {
  it('shows 9 menu items to ADMIN without Posilkalar/Mijozlar', () => {
    const flat = getMenuRowsForRole('ADMIN').flat();
    expect(flat).toHaveLength(9);
    expect(flat).toContain(MENU_LABELS.NEW_PARCEL_RECORD);
    expect(flat).toContain(MENU_LABELS.AI_ASSISTANT);
    expect(flat).toContain(MENU_LABELS.SETTINGS);
    expect(flat).not.toContain(MENU_LABELS.PARCELS);
    expect(flat).not.toContain(MENU_LABELS.CUSTOMERS);
  });

  it('hides ADMIN-only items from EMPLOYEE', () => {
    const flat = getMenuRowsForRole('EMPLOYEE').flat();
    expect(flat).toHaveLength(7);
    expect(flat).toContain(MENU_LABELS.NEW_PARCEL_RECORD);
    expect(flat).not.toContain(MENU_LABELS.PARCELS);
    expect(flat).not.toContain(MENU_LABELS.CUSTOMERS);
    expect(flat).not.toContain(MENU_LABELS.AI_ASSISTANT);
    expect(flat).not.toContain(MENU_LABELS.SETTINGS);
  });
});

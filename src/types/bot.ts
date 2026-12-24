import { Context } from 'grammy';

export type RoleName = 'ADMIN' | 'EMPLOYEE';

export interface AuthUser {
  id: string;
  telegramId: bigint;
  fullName: string;
  username: string | null;
  phone: string | null;
  role: RoleName;
  branchId: string;
  branchName: string;
  isActive: boolean;
}

export interface BotContext extends Context {
  authUser?: AuthUser;
}

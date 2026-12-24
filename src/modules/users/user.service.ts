import { AuthUser, RoleName } from '../../types/bot';

export interface UserRepository {
  findByTelegramId(telegramId: bigint): Promise<AuthUser | null>;
  createUser(input: {
    telegramId: bigint;
    fullName: string;
    username?: string | null;
    phone?: string | null;
    role: RoleName;
    branchId: string;
  }): Promise<AuthUser>;
  listUsers(branchId?: string): Promise<AuthUser[]>;
  updateUserRole(userId: string, role: RoleName): Promise<AuthUser>;
  setUserActive(userId: string, isActive: boolean): Promise<AuthUser>;
}

export class UserService {
  constructor(private readonly repo: UserRepository) {}

  async authenticateByTelegramId(telegramId: bigint | number | string): Promise<AuthUser | null> {
    const id = typeof telegramId === 'bigint' ? telegramId : BigInt(telegramId);
    const user = await this.repo.findByTelegramId(id);
    if (!user || !user.isActive) {
      return null;
    }
    return user;
  }

  async registerEmployee(
    actor: AuthUser,
    input: {
      telegramId: bigint | number | string;
      fullName: string;
      username?: string | null;
      phone?: string | null;
      role?: RoleName;
      branchId?: string;
    }
  ): Promise<AuthUser> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Faqat administrator yangi xodim qo‘sha oladi.');
    }

    const telegramId = typeof input.telegramId === 'bigint'
      ? input.telegramId
      : BigInt(input.telegramId);

    const existing = await this.repo.findByTelegramId(telegramId);
    if (existing) {
      throw new Error('DUPLICATE: Bu Telegram ID allaqachon tizimda ro‘yxatdan o‘tgan.');
    }

    return this.repo.createUser({
      telegramId,
      fullName: input.fullName.trim(),
      username: input.username ?? null,
      phone: input.phone ?? null,
      role: input.role ?? 'EMPLOYEE',
      branchId: input.branchId ?? actor.branchId,
    });
  }

  async listBranchUsers(actor: AuthUser): Promise<AuthUser[]> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Faqat administrator xodimlar ro‘yxatini ko‘ra oladi.');
    }
    return this.repo.listUsers(actor.branchId);
  }

  async changeRole(actor: AuthUser, targetUserId: string, role: RoleName): Promise<AuthUser> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Faqat administrator rol o‘zgartira oladi.');
    }
    return this.repo.updateUserRole(targetUserId, role);
  }

  async setActiveStatus(actor: AuthUser, targetUserId: string, isActive: boolean): Promise<AuthUser> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Faqat administrator foydalanuvchi holatini o‘zgartira oladi.');
    }
    if (actor.id === targetUserId && !isActive) {
      throw new Error('INVALID_OPERATION: Administrator o‘zini o‘chirib qo‘ya olmaydi.');
    }
    return this.repo.setUserActive(targetUserId, isActive);
  }
}

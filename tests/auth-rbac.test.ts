import { describe, expect, it, vi } from 'vitest';
import { UserRepository, UserService } from '../src/modules/users/user.service';
import { createAuthMiddleware, UNAUTHORIZED_MESSAGE } from '../src/bot/middlewares/auth';
import { requireRole } from '../src/bot/middlewares/rbac';
import { AuthUser, BotContext, RoleName } from '../src/types/bot';

function makeInMemoryUserRepo(initialUsers: AuthUser[]): UserRepository {
  const users = [...initialUsers];

  return {
    async findByTelegramId(telegramId: bigint) {
      return users.find((u) => u.telegramId === telegramId) ?? null;
    },
    async createUser(input) {
      const created: AuthUser = {
        id: `user-${users.length + 1}`,
        telegramId: input.telegramId,
        fullName: input.fullName,
        username: input.username ?? null,
        phone: input.phone ?? null,
        role: input.role,
        branchId: input.branchId,
        branchName: 'UCHAR EXPRESS Asosiy Filial',
        isActive: true,
      };
      users.push(created);
      return created;
    },
    async listUsers(branchId?: string) {
      return branchId ? users.filter((u) => u.branchId === branchId) : users;
    },
    async updateUserRole(userId: string, role: RoleName) {
      const user = users.find((u) => u.id === userId);
      if (!user) throw new Error('Not found');
      user.role = role;
      return user;
    },
    async setUserActive(userId: string, isActive: boolean) {
      const user = users.find((u) => u.id === userId);
      if (!user) throw new Error('Not found');
      user.isActive = isActive;
      return user;
    },
  };
}

const adminUser: AuthUser = {
  id: 'u-admin',
  telegramId: 1001n,
  fullName: 'Alisher Admin',
  username: 'admin',
  phone: '+998901112233',
  role: 'ADMIN',
  branchId: 'b-1',
  branchName: 'Asosiy Filial',
  isActive: true,
};

const employeeUser: AuthUser = {
  id: 'u-emp-1',
  telegramId: 2001n,
  fullName: 'Dilshod Xodim',
  username: 'dilshod',
  phone: '+998901112244',
  role: 'EMPLOYEE',
  branchId: 'b-1',
  branchName: 'Asosiy Filial',
  isActive: true,
};

describe('Telegram Auth & RBAC', () => {
  it('blocks unauthorized Telegram users', async () => {
    const repo = makeInMemoryUserRepo([adminUser, employeeUser]);
    const userService = new UserService(repo);
    const authMiddleware = createAuthMiddleware(userService);

    const reply = vi.fn().mockResolvedValue(undefined);
    const next = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      from: { id: 999999 },
      message: { text: '/start' },
      update: { update_id: 1 },
      reply,
    } as unknown as BotContext;

    await authMiddleware(ctx, next);

    expect(next).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining(UNAUTHORIZED_MESSAGE),
      expect.objectContaining({ parse_mode: 'Markdown' })
    );
    expect(ctx.authUser).toBeUndefined();
  });

  it('attaches authUser and allows authorized users', async () => {
    const repo = makeInMemoryUserRepo([adminUser, employeeUser]);
    const userService = new UserService(repo);
    const authMiddleware = createAuthMiddleware(userService);

    const next = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      from: { id: 2001 },
      message: { text: '/start' },
      update: { update_id: 2 },
      reply: vi.fn(),
    } as unknown as BotContext;

    await authMiddleware(ctx, next);

    expect(next).toHaveBeenCalledOnce();
    expect(ctx.authUser?.id).toBe('u-emp-1');
    expect(ctx.authUser?.role).toBe('EMPLOYEE');
  });

  it('prevents EMPLOYEE from accessing ADMIN-only handlers and service actions', async () => {
    const repo = makeInMemoryUserRepo([adminUser, employeeUser]);
    const userService = new UserService(repo);

    await expect(
      userService.registerEmployee(employeeUser, {
        telegramId: 3001n,
        fullName: 'Yangi Xodim',
      })
    ).rejects.toThrow(/FORBIDDEN/);

    const adminGuard = requireRole('ADMIN');
    const reply = vi.fn().mockResolvedValue(undefined);
    const next = vi.fn().mockResolvedValue(undefined);
    const ctx = {
      authUser: employeeUser,
      message: { text: '⚙️ Sozlamalar' },
      reply,
    } as unknown as BotContext;

    await adminGuard(ctx, next);

    expect(next).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledWith('⛔ Sizda ushbu bo‘limga kirish huquqi yo‘q.');
  });

  it('allows ADMIN to register a new employee', async () => {
    const repo = makeInMemoryUserRepo([adminUser]);
    const userService = new UserService(repo);

    const created = await userService.registerEmployee(adminUser, {
      telegramId: 3002n,
      fullName: 'Sardor Xodim',
      role: 'EMPLOYEE',
    });

    expect(created.telegramId).toBe(3002n);
    expect(created.role).toBe('EMPLOYEE');
    expect(created.branchId).toBe('b-1');
  });
});

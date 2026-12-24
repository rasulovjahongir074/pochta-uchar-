import { PrismaClient, RoleCode } from '@prisma/client';
import { AuthUser, RoleName } from '../../types/bot';
import { UserRepository } from './user.service';

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  private mapUser(record: {
    id: string;
    telegramId: bigint;
    fullName: string;
    username: string | null;
    phone: string | null;
    isActive: boolean;
    branchId: string;
    role: { code: RoleCode };
    branch: { name: string };
  }): AuthUser {
    return {
      id: record.id,
      telegramId: record.telegramId,
      fullName: record.fullName,
      username: record.username,
      phone: record.phone,
      role: record.role.code as RoleName,
      branchId: record.branchId,
      branchName: record.branch.name,
      isActive: record.isActive,
    };
  }

  async findByTelegramId(telegramId: bigint): Promise<AuthUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { telegramId },
      include: { role: true, branch: true },
    });

    return user ? this.mapUser(user) : null;
  }

  async createUser(input: {
    telegramId: bigint;
    fullName: string;
    username?: string | null;
    phone?: string | null;
    role: RoleName;
    branchId: string;
  }): Promise<AuthUser> {
    const roleRecord = await this.prisma.role.findUniqueOrThrow({
      where: { code: input.role },
    });

    const created = await this.prisma.user.create({
      data: {
        telegramId: input.telegramId,
        fullName: input.fullName,
        username: input.username ?? null,
        phone: input.phone ?? null,
        roleId: roleRecord.id,
        branchId: input.branchId,
      },
      include: { role: true, branch: true },
    });

    return this.mapUser(created);
  }

  async listUsers(branchId?: string): Promise<AuthUser[]> {
    const users = await this.prisma.user.findMany({
      where: branchId ? { branchId } : undefined,
      include: { role: true, branch: true },
      orderBy: { createdAt: 'asc' },
    });

    return users.map((u) => this.mapUser(u));
  }

  async updateUserRole(userId: string, role: RoleName): Promise<AuthUser> {
    const roleRecord = await this.prisma.role.findUniqueOrThrow({
      where: { code: role },
    });

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { roleId: roleRecord.id },
      include: { role: true, branch: true },
    });

    return this.mapUser(updated);
  }

  async setUserActive(userId: string, isActive: boolean): Promise<AuthUser> {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { isActive },
      include: { role: true, branch: true },
    });

    return this.mapUser(updated);
  }
}

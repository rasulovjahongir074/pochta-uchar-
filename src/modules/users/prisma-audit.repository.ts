import { Prisma, PrismaClient } from '@prisma/client';
import { AuditLogInput, AuditRepository } from './audit.service';

export class PrismaAuditRepository implements AuditRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(entry: AuditLogInput): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        userId: entry.userId ?? null,
        branchId: entry.branchId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        details: entry.details
          ? (entry.details as Prisma.InputJsonValue)
          : Prisma.JsonNull,
      },
    });
  }
}

export interface AuditLogInput {
  userId?: string | null;
  branchId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
}

export interface AuditRepository {
  create(entry: AuditLogInput): Promise<void>;
}

export class AuditService {
  constructor(private readonly repo: AuditRepository) {}

  async log(entry: AuditLogInput): Promise<void> {
    await this.repo.create(entry);
  }
}

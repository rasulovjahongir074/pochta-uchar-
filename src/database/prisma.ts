import { PrismaClient } from '@prisma/client';
import { getLogger } from '../utils/logger';

let prismaInstance: PrismaClient | null = null;

export function getPrismaClient(): PrismaClient {
  if (!prismaInstance) {
    prismaInstance = new PrismaClient({
      log:
        process.env.NODE_ENV === 'development'
          ? ['warn', 'error']
          : ['error'],
    });
  }
  return prismaInstance;
}

export async function checkDatabaseHealth(client: PrismaClient = getPrismaClient()): Promise<boolean> {
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    try {
      await client.$queryRaw`SELECT 1`;
      return true;
    } catch (error) {
      getLogger().error({ err: error }, 'Database health check failed');
      return false;
    }
  }
}

export async function disconnectPrisma(): Promise<void> {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
}

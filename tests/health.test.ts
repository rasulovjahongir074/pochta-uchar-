import { afterEach, describe, expect, it } from 'vitest';
import { Server } from 'node:http';
import { createHealthServer } from '../src/server/health';

describe('Health check server', () => {
  let server: Server | null = null;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('returns 200 ok when database is connected', async () => {
    server = createHealthServer({ checkDb: async () => true });
    await new Promise<void>((resolve) => server!.listen(0, resolve));

    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Invalid address');

    const res = await fetch(`http://127.0.0.1:${address.port}/health`);
    const body = (await res.json()) as { status: string; database: string };

    expect(res.status).toBe(200);
    expect(body.status).toBe('ok');
    expect(body.database).toBe('connected');
  });

  it('returns 503 degraded when database is disconnected', async () => {
    server = createHealthServer({ checkDb: async () => false });
    await new Promise<void>((resolve) => server!.listen(0, resolve));

    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Invalid address');

    const res = await fetch(`http://127.0.0.1:${address.port}/health`);
    const body = (await res.json()) as { status: string; database: string };

    expect(res.status).toBe(503);
    expect(body.status).toBe('degraded');
    expect(body.database).toBe('disconnected');
  });
});

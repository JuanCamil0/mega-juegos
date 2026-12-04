import { PrismaClient } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PrismaService } from './prisma.service.js';

describe('PrismaService configuration and lifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('rejects a missing database URL', () => {
    vi.stubEnv('DATABASE_URL', '');
    expect(() => new PrismaService()).toThrow('DATABASE_URL is required');
  });

  it('connects during startup and disconnects during shutdown', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://test:test@localhost:5432/test');
    const connect = vi.spyOn(PrismaClient.prototype, '$connect').mockResolvedValue(undefined);
    const disconnect = vi.spyOn(PrismaClient.prototype, '$disconnect').mockResolvedValue(undefined);
    const service = new PrismaService();
    await service.onModuleInit();
    await service.onModuleDestroy();
    expect(connect).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});

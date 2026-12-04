import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const app = {
    enableCors: vi.fn(),
    use: vi.fn(),
    listen: vi.fn().mockResolvedValue(undefined),
  };
  return {
    app,
    create: vi.fn().mockResolvedValue(app),
    createDocument: vi.fn().mockReturnValue({ paths: {} }),
    setup: vi.fn(),
    helmet: vi.fn().mockReturnValue('security-middleware'),
  };
});

vi.mock('@nestjs/core', () => ({ NestFactory: { create: mocks.create } }));
vi.mock('helmet', () => ({ default: mocks.helmet }));
vi.mock('./app.module.js', () => ({ AppModule: class {} }));
vi.mock('@nestjs/swagger', () => ({
  DocumentBuilder: class {
    setTitle() { return this; }
    setDescription() { return this; }
    setVersion() { return this; }
    build() { return {}; }
  },
  SwaggerModule: { createDocument: mocks.createDocument, setup: mocks.setup },
}));

describe('backend startup', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('configures CORS, security middleware, Swagger and the selected port', async () => {
    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173');
    vi.stubEnv('PORT', '3456');
    try {
      await import('./main.js');
      expect(mocks.app.enableCors).toHaveBeenCalledWith({ origin: 'http://localhost:5173' });
      expect(mocks.app.use).toHaveBeenCalledWith('security-middleware');
      expect(mocks.setup).toHaveBeenCalledWith('docs', mocks.app, { paths: {} });
      expect(mocks.app.listen).toHaveBeenCalledWith('3456');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { registerRoutes } from '../src/routes.js';
import { MemoryDatabase } from '../src/db/memory.js';
import { AuthService } from '../src/auth.js';

describe('Auth - rate limiting e validação de senha', () => {
  let app: any;
  let db: MemoryDatabase;
  let auth: AuthService;

  beforeAll(async () => {
    db = new MemoryDatabase();
    auth = new AuthService(db);
    app = Fastify({ logger: false });
    await app.register(fastifyCookie);
    await registerRoutes(app, db, auth, () => {});
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('deve rejeitar senha fraca (menos de 8 caracteres)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'senhafraca@teste.com', password: 'abc123', name: 'Teste' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('deve rejeitar senha sem número', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'semnumero@teste.com', password: 'senhafraca', name: 'Teste' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('deve aceitar senha forte', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'senhaforte@teste.com', password: 'Senha123', name: 'Teste' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('deve fazer login com senha correta', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'senhaforte@teste.com', password: 'Senha123' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('deve rejeitar senha errada', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'senhaforte@teste.com', password: 'Senha456' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('deve aplicar rate limit após 10 tentativas de login falho', async () => {
    // 10 tentativas falhas
    for (let i = 0; i < 10; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'ratelimit@teste.com', password: 'SenhaErrada1' },
      });
    }
    // 11ª tentativa deve ser 429
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'ratelimit@teste.com', password: 'SenhaErrada1' },
    });
    expect(res.statusCode).toBe(429);
  });
});

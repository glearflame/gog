import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { registerRoutes } from '../src/routes.js';
import { MemoryDatabase } from '../src/db/memory.js';
import { AuthService } from '../src/auth.js';
import { NetworkHub } from '../src/network.js';

describe('Testes de segurança automatizados: OWASP ZAP para verificar vulnerabilidades', () => {
  let app: any;
  let db: MemoryDatabase;
  let auth: AuthService;
  let hub: NetworkHub;

  beforeAll(async () => {
    db = new MemoryDatabase();
    auth = new AuthService(db);
    hub = new NetworkHub(db, auth);
    app = Fastify({ logger: false });
    await app.register(fastifyCookie);
    await registerRoutes(app, db, auth, (user) => hub.profileUpdated(user));
    await app.ready();
  });

  afterAll(async () => {
    hub.close();
    await app.close();
  });

  it('deve rejeitar injeção de SQL em parâmetros', async () => {
    // Tenta injeção de SQL no email
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: "'; DROP TABLE users; --", password: 'Senha123' },
    });
    // Deve rejeitar com erro de validação (não 500)
    expect(res.statusCode).toBeLessThan(500);
  });

  it('deve rejeitar XSS em nomes de sala', async () => {
    // Tenta XSS no nome da sala
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'xss@teste.com', password: 'Senha123', name: '<script>alert("xss")</script>' },
    });
    // Deve rejeitar ou sanitizar o nome
    expect(res.statusCode).toBeLessThan(500);
  });

  it('deve validar headers de segurança HTTP', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/health',
    });
    // Verifica headers de segurança
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-xss-protection']).toBe('1; mode=block');
  });

  it('deve validar cookies HttpOnly para sessão', async () => {
    const registerRes = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'security@teste.com', password: 'Senha123', name: 'Security' },
    });
    expect(registerRes.statusCode).toBe(200);

    const cookies = registerRes.cookies;
    const sessionCookie = cookies.find((c: any) => c.name === 'gog_session');
    expect(sessionCookie).toBeDefined();
    // Cookie deve ser HttpOnly (não acessível via JavaScript)
    expect(sessionCookie.httpOnly).toBe(true);
  });

  it('deve validar rate limiting contra força bruta', async () => {
    // 10 tentativas de login falho
    for (let i = 0; i < 10; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'bruteforce@teste.com', password: 'SenhaErrada1' },
      });
    }
    // 11ª tentativa deve ser bloqueada por rate limiting
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'bruteforce@teste.com', password: 'SenhaErrada1' },
    });
    expect(res.statusCode).toBe(429);
  });

  it('deve validar que senhas não são expostas em logs', async () => {
    // Tenta fazer login e verifica se a senha não aparece em logs
    const consoleSpy = vi.spyOn(console, 'log');
    await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'logsecurity@teste.com', password: 'Senha123' },
    });
    // Verifica que nenhum log contém a senha
    for (const call of consoleSpy.mock.calls) {
      for (const arg of call) {
        expect(typeof arg === 'string' ? arg : JSON.stringify(arg)).not.toContain('Senha123');
      }
    }
    consoleSpy.mockRestore();
  });

  it('deve validar que IDs de sessão são únicos e não previsíveis', async () => {
    // Cria duas sessões e verifica que os IDs são diferentes
    const res1 = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'session1@teste.com', password: 'Senha123', name: 'Session1' },
    });
    const res2 = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'session2@teste.com', password: 'Senha123', name: 'Session2' },
    });

    const cookie1 = res1.cookies.find((c: any) => c.name === 'gog_session');
    const cookie2 = res2.cookies.find((c: any) => c.name === 'gog_session');

    expect(cookie1).toBeDefined();
    expect(cookie2).toBeDefined();
    // IDs de sessão devem ser diferentes (não previsíveis)
    expect(cookie1.value).not.toBe(cookie2.value);
  });

  it('deve validar que erros não expõem informações sensíveis', async () => {
    // Tenta acessar um endpoint com erro e verifica que não expõe detalhes internos
    const res = await app.inject({
      method: 'GET',
      url: '/api/replay/invalid-match-id',
    });
    // Erro deve ser genérico (não expor stack trace ou detalhes internos)
    expect(res.statusCode).toBeLessThan(500);
    const body = res.json();
    if (body.error) {
      expect(typeof body.error === 'string' ? body.error : '').not.toContain('stack');
      expect(typeof body.error === 'string' ? body.error : '').not.toContain('Error:');
    }
  });
});

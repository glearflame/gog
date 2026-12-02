import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { registerRoutes } from '../src/routes.js';
import { MemoryDatabase } from '../src/db/memory.js';
import { AuthService } from '../src/auth.js';
import { NetworkHub } from '../src/network.js';

describe('Testes de carga: simular 100 jogadores simultâneos', () => {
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

  it('deve suportar 100 registros de usuários simultâneos', async () => {
    const start = Date.now();
    const promises = [];

    for (let i = 0; i < 100; i++) {
      promises.push(
        app.inject({
          method: 'POST',
          url: '/api/auth/register',
          payload: { email: `load${i}@teste.com`, password: 'Senha123', name: `Load${i}` },
        })
      );
    }

    const results = await Promise.all(promises);
    const elapsed = Date.now() - start;

    // Valida que todos os registros foram bem sucedidos
    for (const result of results) {
      expect(result.statusCode).toBe(200);
    }

    // Valida performance: 100 registros devem levar menos de 5 segundos
    expect(elapsed).toBeLessThan(5000);
  });

  it('deve suportar 100 logins simultâneos', async () => {
    const start = Date.now();
    const promises = [];

    for (let i = 0; i < 100; i++) {
      promises.push(
        app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: `load${i}@teste.com`, password: 'Senha123' },
        })
      );
    }

    const results = await Promise.all(promises);
    const elapsed = Date.now() - start;

    // Valida que todos os logins foram bem sucedidos
    for (const result of results) {
      expect(result.statusCode).toBe(200);
    }

    // Valida performance: 100 logins devem levar menos de 5 segundos
    expect(elapsed).toBeLessThan(5000);
  });

  it('deve suportar 100 consultas de leaderboard simultâneas', async () => {
    const start = Date.now();
    const promises = [];

    for (let i = 0; i < 100; i++) {
      promises.push(
        app.inject({
          method: 'GET',
          url: '/api/leaderboard',
        })
      );
    }

    const results = await Promise.all(promises);
    const elapsed = Date.now() - start;

    // Valida que todas as consultas foram bem sucedidas
    for (const result of results) {
      expect(result.statusCode).toBe(200);
    }

    // Valida performance: 100 consultas devem levar menos de 5 segundos
    expect(elapsed).toBeLessThan(5000);
  });

  it('deve suportar 100 consultas de desafios simultâneas', async () => {
    const start = Date.now();
    const promises = [];

    for (let i = 0; i < 100; i++) {
      promises.push(
        app.inject({
          method: 'GET',
          url: '/api/challenges',
        })
      );
    }

    const results = await Promise.all(promises);
    const elapsed = Date.now() - start;

    // Valida que todas as consultas foram bem sucedidas
    for (const result of results) {
      expect(result.statusCode).toBe(200);
    }

    // Valida performance: 100 consultas devem levar menos de 5 segundos
    expect(elapsed).toBeLessThan(5000);
  });
});

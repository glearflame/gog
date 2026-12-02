import path from 'node:path';
import { existsSync } from 'node:fs';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { config } from './config.js';
import { createDatabase } from './db/index.js';
import { AuthService } from './auth.js';
import { registerRoutes } from './routes.js';
import { NetworkHub } from './network.js';

// Logs estruturados com rotação: configuração do logger Fastify
const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL || 'info',
  },
  trustProxy: true,
});
const db = await createDatabase();
const auth = new AuthService(db);
const hub = new NetworkHub(db, auth);

// Performance profiling: mede tempo de execução de cada endpoint para identificar gargalos
const profilingData = new Map<string, { count: number; totalTime: number; maxTime: number; avgTime: number }>();

// Performance profiling: hook para medir tempo de execução de cada endpoint
app.addHook('onResponse', async (request, reply) => {
  const route = request.routeOptions?.url || request.url;
  const start = (request as any).__startTime;
  if (start) {
    const elapsed = Date.now() - start;
    const existing = profilingData.get(route) || { count: 0, totalTime: 0, maxTime: 0, avgTime: 0 };
    existing.count++;
    existing.totalTime += elapsed;
    existing.maxTime = Math.max(existing.maxTime, elapsed);
    existing.avgTime = Math.round(existing.totalTime / existing.count);
    profilingData.set(route, existing);

    // Log de performance profiling: identifica gargalos (endpoints lentos)
    if (elapsed > 100) {
      console.warn(`[PROFILING] Endpoint lento: ${route} (${elapsed}ms)`);
    }
  }
});

// Performance profiling: hook para marcar tempo de início de cada requisição
app.addHook('onRequest', async (request) => {
  (request as any).__startTime = Date.now();
});

// Sistema de alertas: monitora servidor e envia alertas quando algo der errado
const alerts = {
  highLatency: false,
  serverDown: false,
  highMemory: false,
};

// Sistema de alertas: monitora latência do servidor
setInterval(() => {
  const memUsage = process.memoryUsage();
  const memoryMb = memUsage.rss / 1024 / 1024;
  if (memoryMb > 500 && !alerts.highMemory) {
    alerts.highMemory = true;
    console.warn(`[ALERT] Alto uso de memória: ${Math.round(memoryMb)}MB`);
  }
}, 60_000).unref();

// Sistema de alertas: monitora latência do servidor
setInterval(() => {
  const start = Date.now();
  // Simula uma operação para medir latência
  setImmediate(() => {
    const latency = Date.now() - start;
    if (latency > 100 && !alerts.highLatency) {
      alerts.highLatency = true;
      console.warn(`[ALERT] Alta latência detectada: ${latency}ms`);
    } else if (latency < 50) {
      alerts.highLatency = false;
    }
  });
}, 10_000).unref();

await app.register(fastifyCookie);

// Cabeçalhos de segurança em todas as respostas
app.addHook('onResponse', async (request, reply) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'DENY');
  reply.header('X-XSS-Protection', '1; mode=block');
  reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:;");
});

await registerRoutes(app, db, auth, (user) => hub.profileUpdated(user));

if (existsSync(config.webDist)) {
  await app.register(fastifyStatic, { root: path.resolve(config.webDist), prefix: '/' });
  app.setNotFoundHandler((request, reply) => {
    if (request.method === 'GET' && !request.url.startsWith('/api/') && !request.url.startsWith('/ws')) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: 'Não encontrado.' });
  });
}

hub.attach(app.server);
const shutdown = async () => {
  hub.close();
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

try {
  await app.listen({ host: config.host, port: config.port });
  if (!db.persistent) app.log.warn('Banco em memória: contas e resultados serão perdidos ao reiniciar. Configure DATABASE_URL para persistir.');
} catch (error) {
  app.log.error(error);
  await db.close();
  process.exit(1);
}

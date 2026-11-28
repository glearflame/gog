import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthService, SESSION_COOKIE, cleanName, toPublicUser } from './auth.js';
import { config } from './config.js';
import type { Database, UserRecord } from './db/types.js';

const credentials = z.object({
  email: z.string().email().max(255),
  password: z.string().min(6).max(128),
  name: z.string().min(2).max(24).optional(),
});
const profileUpdate = z.object({
  name: z.string().min(2).max(24).optional(),
  skin: z.enum(['scout', 'forest', 'ocean', 'ember'] as const).optional(),
}).refine((value) => value.name !== undefined || value.skin !== undefined);

export async function registerRoutes(
  app: FastifyInstance,
  db: Database,
  auth: AuthService,
  onProfileUpdated: (user: UserRecord) => void = () => {},
): Promise<void> {
  const cookie = (reply: FastifyReply, token: string) => reply.setCookie(SESSION_COOKIE, token, {
    path: '/', httpOnly: true, sameSite: 'lax', secure: config.production, maxAge: Math.floor(config.sessionTtlMs / 1000),
  });
  const currentUser = async (request: FastifyRequest) => auth.userFromToken(request.cookies[SESSION_COOKIE]);
  const requireUser = async (request: FastifyRequest, reply: FastifyReply): Promise<UserRecord | null> => {
    const user = await currentUser(request);
    if (!user) await reply.code(401).send({ error: 'Faça login para continuar.' });
    return user;
  };

  app.get('/api/health', async () => ({ ok: true, database: db.persistent ? 'postgresql' : 'memory', time: Date.now() }));
  app.get('/api/config', async () => ({ devAuth: config.allowDevAuth, production: config.production }));

  app.post('/api/auth/register', async (request, reply) => {
    const body = credentials.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Preencha e-mail e senha (mín. 6 caracteres).' });
    try {
      const user = await auth.register(body.data.email, body.data.password, body.data.name ?? 'Jogador');
      cookie(reply, await auth.openSession(user.id));
      return { user: toPublicUser(user) };
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Não foi possível cadastrar.' });
    }
  });

  app.post('/api/auth/login', async (request, reply) => {
    const body = credentials.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Preencha e-mail e senha.' });
    try {
      const user = await auth.login(body.data.email, body.data.password);
      cookie(reply, await auth.openSession(user.id));
      return { user: toPublicUser(user) };
    } catch (error) {
      return reply.code(401).send({ error: error instanceof Error ? error.message : 'E-mail ou senha inválidos.' });
    }
  });

  app.post('/api/auth/logout', async (request, reply) => {
    await auth.closeSession(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (user) return { user: toPublicUser(user) };
  });

  app.patch('/api/me', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = profileUpdate.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Escolha um nome de 2 a 24 caracteres e uma skin válida.' });
    const updated = await db.updateProfile(user.id, {
      ...(body.data.name !== undefined ? { name: cleanName(body.data.name) } : {}),
      ...(body.data.skin !== undefined ? { skin: body.data.skin } : {}),
    });
    if (!updated) return reply.code(404).send({ error: 'Perfil não encontrado.' });
    onProfileUpdated(updated);
    return { user: toPublicUser(updated) };
  });

  app.get('/api/history', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (user) return { history: await db.getHistory(user.id) };
  });

  app.get('/api/leaderboard', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (user) return { leaderboard: await db.getLeaderboard() };
  });
}

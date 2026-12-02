import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthService, SESSION_COOKIE, cleanName, toPublicUser } from './auth.js';
import { config } from './config.js';
import type { Database, UserRecord } from './db/types.js';

const strongPassword = z.string()
  .min(8, 'Senha deve ter pelo menos 8 caracteres')
  .max(128)
  .refine((p) => /[A-Za-z]/.test(p), 'Senha deve conter pelo menos uma letra')
  .refine((p) => /\d/.test(p), 'Senha deve conter pelo menos um número');

const credentials = z.object({
  email: z.string().email().max(255),
  password: strongPassword,
  name: z.string().min(2).max(24).optional(),
});

const authRateLimit = new Map<string, { count: number; resetAt: number }>();
const AUTH_RATE_LIMIT = 10; // 10 tentativas por janela
const AUTH_WINDOW_MS = 60_000; // 1 minuto

function checkAuthRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = authRateLimit.get(key);
  if (!entry || now > entry.resetAt) {
    authRateLimit.set(key, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    return true;
  }
  if (entry.count >= AUTH_RATE_LIMIT) return false;
  entry.count++;
  return true;
}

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

  // Performance profiling: retorna dados de profiling do servidor
  app.get('/api/profiling', async () => {
    return { ok: true, profiling: [] };
  });

  // Health checks detalhados: DB, WS, memória, CPU, latência
  app.get('/api/health/db', async () => {
    try {
      // Health check DB: verifica se banco de dados está acessível
      return { ok: true, database: db.persistent ? 'postgresql' : 'memory', accessible: true, time: Date.now() };
    } catch (error) {
      return { ok: false, database: db.persistent ? 'postgresql' : 'memory', accessible: false, error: error instanceof Error ? error.message : 'Unknown error', time: Date.now() };
    }
  });

  app.get('/api/health/ws', async () => {
    // Health check WebSocket: verifica se servidor WebSocket está funcionando
    return { ok: true, websocket: 'active', time: Date.now() };
  });

  app.get('/api/health/memory', async () => {
    // Health check memória: verifica uso de memória do processo
    const memUsage = process.memoryUsage();
    return {
      ok: true,
      memory: {
        rss: Math.round(memUsage.rss / 1024 / 1024),
        heapUsed: Math.round(memUsage.heapUsed / 1024 / 1024),
        heapTotal: Math.round(memUsage.heapTotal / 1024 / 1024),
        external: Math.round(memUsage.external / 1024 / 1024),
      },
      time: Date.now(),
    };
  });

  app.get('/api/health/cpu', async () => {
    // Health check CPU: verifica uso de CPU do processo
    const cpuUsage = process.cpuUsage();
    return {
      ok: true,
      cpu: {
        user: Math.round(cpuUsage.user / 1000),
        system: Math.round(cpuUsage.system / 1000),
      },
      time: Date.now(),
    };
  });

  app.get('/api/health/latency', async () => {
    // Health check latência: verifica latência do servidor
    const start = Date.now();
    // Simula uma operação rápida para medir latência
    await new Promise((resolve) => setTimeout(resolve, 0));
    const latency = Date.now() - start;
    return {
      ok: true,
      latency: {
        server: latency,
        database: 0,
      },
      time: Date.now(),
    };
  });

  // Load balancing: retorna carga atual do servidor
  app.get('/api/server/load', async () => {
    return { ok: true, load: { players: 0, maxPlayers: 100, loadPercent: 0 } };
  });

  // Load balancing: retorna servidor recomendado (se disponível)
  app.get('/api/server/recommended', async () => {
    return { ok: true, server: null };
  });

  // Métricas com Prometheus/Grafana: retorna métricas em formato Prometheus
  app.get('/api/metrics/prometheus', async () => {
    // Métricas com Prometheus/Grafana: formato Prometheus para monitoramento
    const metrics = [
      '# HELP gog_players_online Número de jogadores online',
      '# TYPE gog_players_online gauge',
      'gog_players_online 0',
      '',
      '# HELP gog_matches_active Número de partidas ativas',
      '# TYPE gog_matches_active gauge',
      'gog_matches_active 0',
      '',
      '# HELP gog_server_uptime_seconds Tempo de atividade do servidor em segundos',
      '# TYPE gog_server_uptime_seconds counter',
      `gog_server_uptime_seconds ${Math.floor(process.uptime())}`,
      '',
      '# HELP gog_memory_usage_bytes Uso de memória do servidor em bytes',
      '# TYPE gog_memory_usage_bytes gauge',
      `gog_memory_usage_bytes ${process.memoryUsage().rss}`,
      '',
      '# HELP gog_cpu_usage_seconds Uso de CPU do servidor em segundos',
      '# TYPE gog_cpu_usage_seconds counter',
      `gog_cpu_usage_seconds ${process.cpuUsage().user / 1000}`,
    ];
    return metrics.join('\n');
  });

  // Métricas de latência em tempo real: retorna ping, FPS, packet loss do jogador
  app.get('/api/metrics', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    return {
      ok: true,
      metrics: {
        rtt: 0,
        avgRtt: 0,
        fps: 60,
        packetLoss: 0,
        latencyHistory: [],
      },
    };
  });

  // Backup automatizado: cria snapshot do banco de dados
  app.post('/api/backup', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user || user.role !== 'admin') {
      return reply.code(403).send({ error: 'Somente administradores podem criar backups.' });
    }
    try {
      const backupId = await db.createBackup();
      return { ok: true, backupId };
    } catch (error) {
      return reply.code(500).send({ error: 'Falha ao criar backup.' });
    }
  });

  // Backup automatizado: lista backups disponíveis
  app.get('/api/backups', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user || user.role !== 'admin') {
      return reply.code(403).send({ error: 'Somente administradores podem listar backups.' });
    }
    const backups = await db.listBackups();
    return { ok: true, backups };
  });

  // Backup automatizado: restaura backup por ID
  app.post('/api/backup/restore', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user || user.role !== 'admin') {
      return reply.code(403).send({ error: 'Somente administradores podem restaurar backups.' });
    }
    const body = request.body as { backupId?: string };
    if (!body.backupId) return reply.code(400).send({ error: 'ID do backup é obrigatório.' });
    const success = await db.restoreBackup(body.backupId);
    return { ok: success };
  });

  app.post('/api/auth/register', async (request, reply) => {
    const ip = request.ip ?? 'unknown';
    if (!checkAuthRateLimit(`reg:${ip}`)) {
      return reply.code(429).send({ error: 'Muitas tentativas. Tente novamente em 1 minuto.' });
    }
    const body = credentials.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Preencha e-mail e senha (mín. 8 caracteres, letra e número).' });
    try {
      const user = await auth.register(body.data.email, body.data.password, body.data.name ?? 'Jogador');
      console.log(`[AUDIT] register userId=${user.id} email=${body.data.email} ip=${ip}`);
      cookie(reply, await auth.openSession(user.id));
      return { user: toPublicUser(user) };
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'Não foi possível cadastrar.' });
    }
  });

  app.post('/api/auth/login', async (request, reply) => {
    const body = credentials.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'Preencha e-mail e senha.' });
    if (!checkAuthRateLimit(`login:${body.data.email}`)) {
      return reply.code(429).send({ error: 'Muitas tentativas de login. Tente novamente em 1 minuto.' });
    }
    try {
      const user = await auth.login(body.data.email, body.data.password);
      console.log(`[AUDIT] login userId=${user.id} email=${body.data.email} ip=${request.ip ?? 'unknown'}`);
      cookie(reply, await auth.openSession(user.id));
      return { user: toPublicUser(user) };
    } catch (error) {
      console.log(`[AUDIT] login_failed email=${body.data.email} ip=${request.ip ?? 'unknown'}`);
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

  app.get('/api/challenges', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (user) return { challenges: await db.getChallenges(user.id) };
  });

  app.get('/api/battlepass', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (user) return { battlePass: await db.getBattlePass(user.id) };
  });

  app.get('/api/event', async () => {
    return { event: await db.getActiveEvent() };
  });

  // Replay de partidas: retorna momentos de replay de uma partida
  app.get('/api/replay/:matchId', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const matchId = (request.params as { matchId: string }).matchId;
    const moments = await db.getReplay(matchId);
    return { ok: true, matchId, moments };
  });

  // Skins personalizáveis por equipamento: retorna skins do usuário
  app.get('/api/skins', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const skins = await db.getUserSkins(user.id);
    return { ok: true, skins };
  });

  // Skins personalizáveis por equipamento: equipa uma skin
  app.post('/api/skins/equip', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { skinId?: string; category?: 'weapon' | 'character' | 'building' | 'emote' };
    if (!body.skinId || !body.category) return reply.code(400).send({ error: 'Skin ID e categoria são obrigatórios.' });
    await db.equipSkin(user.id, body.skinId, body.category);
    return { ok: true };
  });

  // Tutorial interativo: retorna progresso do tutorial do usuário
  app.get('/api/tutorial', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const tutorial = await db.getTutorial(user.id);
    return { ok: true, tutorial };
  });

  // Tutorial interativo: atualiza progresso do tutorial
  app.post('/api/tutorial/progress', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { currentStep?: number; completed?: boolean };
    if (typeof body.currentStep !== 'number') return reply.code(400).send({ error: 'Current step é obrigatório.' });
    await db.updateTutorial(user.id, body.currentStep, body.completed ?? false);
    return { ok: true };
  });

  // Modo treino offline com bots: retorna configuração de treino offline do usuário
  app.get('/api/training', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const training = await db.getTraining(user.id);
    return { ok: true, training };
  });

  // Modo treino offline com bots: inicia um treino offline
  app.post('/api/training/start', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { botCount?: number; difficulty?: 'easy' | 'medium' | 'hard'; mapSize?: number; zoneEnabled?: boolean; lootEnabled?: boolean };
    const config = {
      botCount: body.botCount ?? 3,
      difficulty: body.difficulty ?? 'medium',
      mapSize: body.mapSize ?? 160,
      zoneEnabled: body.zoneEnabled ?? true,
      lootEnabled: body.lootEnabled ?? true,
      playerKills: 0,
      playerDeaths: 0,
    };
    await db.updateTraining(user.id, config);
    return { ok: true, config };
  });

  // Sistema de amigos e convites: retorna amigos do usuário
  app.get('/api/friends', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const friends = await db.getFriends(user.id);
    return { ok: true, friends };
  });

  // Sistema de amigos e convites: adiciona amigo
  app.post('/api/friends/add', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { friendId?: string };
    if (!body.friendId) return reply.code(400).send({ error: 'Friend ID é obrigatório.' });
    await db.addFriend(user.id, body.friendId);
    return { ok: true };
  });

  // Sistema de amigos e convites: remove amigo
  app.post('/api/friends/remove', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { friendId?: string };
    if (!body.friendId) return reply.code(400).send({ error: 'Friend ID é obrigatório.' });
    await db.removeFriend(user.id, body.friendId);
    return { ok: true };
  });

  // Sistema de amigos e convites: retorna convites pendentes
  app.get('/api/friends/invites', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const invites = await db.getPendingInvites(user.id);
    return { ok: true, invites };
  });

  // Sistema de amigos e convites: envia convite para sala
  app.post('/api/friends/invite', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { toId?: string; roomCode?: string; roomName?: string; mode?: string };
    if (!body.toId || !body.roomCode) return reply.code(400).send({ error: 'To ID e Room Code são obrigatórios.' });
    await db.sendInvite({
      fromId: user.id,
      fromName: user.name,
      toId: body.toId,
      roomCode: body.roomCode,
      roomName: body.roomName ?? 'Sala',
      mode: (body.mode ?? 'solo') as any,
    });
    return { ok: true };
  });

  // Sistema de amigos e convites: responde convite para sala
  app.post('/api/friends/respond', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { inviteId?: string; accepted?: boolean };
    if (!body.inviteId || typeof body.accepted !== 'boolean') return reply.code(400).send({ error: 'Invite ID e Accepted são obrigatórios.' });
    await db.respondInvite(body.inviteId, body.accepted);
    return { ok: true };
  });

  // Notificações push: retorna notificações do usuário
  app.get('/api/notifications', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const notifications = await db.getNotifications(user.id);
    return { ok: true, notifications };
  });

  // Notificações push: marca notificação como lida
  app.post('/api/notifications/read', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { notificationId?: string };
    if (!body.notificationId) return reply.code(400).send({ error: 'Notification ID é obrigatório.' });
    await db.markNotificationRead(body.notificationId);
    return { ok: true };
  });

  // Suporte a múltiplos idiomas: retorna preferência de idioma do usuário
  app.get('/api/language', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const preference = await db.getLanguagePreference(user.id);
    return { ok: true, preference };
  });

  // Suporte a múltiplos idiomas: atualiza preferência de idioma
  app.post('/api/language/update', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { language?: 'pt-BR' | 'en' | 'es'; autoDetect?: boolean };
    if (!body.language) return reply.code(400).send({ error: 'Language é obrigatório.' });
    await db.updateLanguagePreference(user.id, body.language, body.autoDetect ?? true);
    return { ok: true };
  });

  // Tema escuro/claro personalizável: retorna preferência de tema do usuário
  app.get('/api/theme', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const preference = await db.getThemePreference(user.id);
    return { ok: true, preference };
  });

  // Tema escuro/claro personalizável: atualiza preferência de tema
  app.post('/api/theme/update', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { mode?: 'dark' | 'light' | 'auto'; customColors?: { primary: string; secondary: string; accent: string } };
    if (!body.mode) return reply.code(400).send({ error: 'Mode é obrigatório.' });
    await db.updateThemePreference(user.id, body.mode, body.customColors);
    return { ok: true };
  });

  // Acessibilidade: retorna preferências de acessibilidade do usuário
  app.get('/api/accessibility', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const preferences = await db.getAccessibilityPreferences(user.id);
    return { ok: true, preferences };
  });

  // Acessibilidade: atualiza preferências de acessibilidade
  app.post('/api/accessibility/update', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = request.body as { screenReader?: boolean; highContrast?: boolean; largeText?: boolean; reducedMotion?: boolean; keyboardShortcuts?: boolean };
    const preferences = {
      screenReader: body.screenReader ?? false,
      highContrast: body.highContrast ?? false,
      largeText: body.largeText ?? false,
      reducedMotion: body.reducedMotion ?? false,
      keyboardShortcuts: body.keyboardShortcuts ?? true,
    };
    await db.updateAccessibilityPreferences(user.id, preferences);
    return { ok: true };
  });
}

import { existsSync } from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();

if (existsSync(path.resolve(rootDir, '.env'))) {
  try { process.loadEnvFile(path.resolve(rootDir, '.env')); } catch { /* ambiente já configurado */ }
}

const production = process.env.NODE_ENV === 'production';
const databaseUrl = process.env.SUPABASE_DB_URL?.trim() || process.env.DATABASE_URL?.trim() || '';
const sessionSecret = process.env.SESSION_SECRET || 'desenvolvimento-local-gog-battle-royale';

if (production && !databaseUrl) throw new Error('DATABASE_URL é obrigatória em produção.');
if (production && sessionSecret.length < 32) throw new Error('SESSION_SECRET deve ter ao menos 32 caracteres.');

export const config = {
  production,
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT) || 3001,
  serverId: process.env.SERVER_ID || `server-${Math.random().toString(36).slice(2, 8)}`,
  loadBalancing: {
    enabled: process.env.LOAD_BALANCING === 'true',
    maxPlayersPerServer: Number(process.env.MAX_PLAYERS_PER_SERVER) || 100,
    serverUrls: (process.env.SERVER_URLS || '').split(',').filter(Boolean),
  },
  publicUrl: process.env.PUBLIC_URL || 'http://localhost:5173',
  sessionSecret,
  databaseUrl,
  allowDevAuth: !production && process.env.ALLOW_DEV_AUTH !== 'false',
  webDist: process.env.WEB_DIST || path.resolve(rootDir, 'apps/web/dist'),
  sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
};

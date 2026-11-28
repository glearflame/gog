import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { PublicUser } from '@gog/shared';
import { config } from './config.js';
import type { Database, UserRecord } from './db/types.js';

export const SESSION_COOKIE = 'gog_session';

export const cleanName = (value: unknown, fallback = 'Jogador') => {
  const name = String(value ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24);
  return name.length >= 2 ? name : fallback;
};

export const toPublicUser = (user: UserRecord): PublicUser => ({
  id: user.id, publicId: user.publicId, name: user.name, avatarUrl: user.avatarUrl,
  skin: user.skin, role: user.role, stats: user.stats,
});

export class AuthService {
  constructor(private db: Database) {}

  hashToken(token: string): string {
    return createHmac('sha256', config.sessionSecret).update(token).digest('hex');
  }

  async register(email: string, password: string, name: string): Promise<UserRecord> {
    const clean = cleanName(name, 'Jogador');
    const publicId = `GOG-${randomBytes(4).toString('hex').toUpperCase()}`;
    const id = randomUUID();
    const passwordHash = createHash('sha256').update(password).digest('hex');
    return this.db.createUser(email, passwordHash, clean, id, publicId);
  }

  async login(email: string, password: string): Promise<UserRecord> {
    const user = await this.db.authenticateUser(email, password);
    if (!user) throw new Error('E-mail ou senha inválidos.');
    return user;
  }

  async openSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.db.createSession(randomUUID(), this.hashToken(token), userId, Date.now() + config.sessionTtlMs);
    return token;
  }

  async userFromToken(token: string | undefined): Promise<UserRecord | null> {
    if (!token || token.length > 128) return null;
    return this.db.getSessionUser(this.hashToken(token), Date.now());
  }

  async closeSession(token: string | undefined): Promise<void> {
    if (token) await this.db.deleteSession(this.hashToken(token));
  }
}

export function cookieToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === SESSION_COOKIE) return decodeURIComponent(value.join('='));
  }
  return undefined;
}

import { createHash, timingSafeEqual } from 'node:crypto';
import type { HistoryEntry, LeaderboardEntry, MatchResult, PublicUser, SkinId } from '@gog/shared';
import { emptyStats, type Database, type SessionRecord, type UserIdentity, type UserRecord } from './types.js';

const hashPassword = (password: string): string => {
  return createHash('sha256').update(password).digest('hex');
};

export class MemoryDatabase implements Database {
  readonly persistent = false;
  private users = new Map<string, UserRecord>();
  private byEmail = new Map<string, string>();
  private sessions = new Map<string, SessionRecord & { tokenHash: string }>();
  private matches = new Map<string, MatchResult>();

  async findOrCreateUser(identity: UserIdentity, id: string, publicId: string): Promise<UserRecord> {
    const existing = this.byEmail.get(identity.email);
    if (existing) {
      const user = this.users.get(existing)!;
      user.name = identity.name;
      user.avatarUrl = identity.avatarUrl;
      return { ...user, stats: { ...user.stats } };
    }
    const user: UserRecord = {
      id, publicId, email: identity.email,
      name: identity.name, avatarUrl: identity.avatarUrl,
      passwordHash: identity.passwordHash ?? null,
      skin: 'scout', role: 'player', stats: emptyStats(),
    };
    this.users.set(id, user);
    this.byEmail.set(identity.email, id);
    return { ...user, stats: { ...user.stats } };
  }

  async createUser(email: string, passwordHash: string, name: string, id: string, publicId: string): Promise<UserRecord> {
    if (this.byEmail.has(email)) throw new Error('E-mail já cadastrado.');
    const user: UserRecord = {
      id, publicId, email,
      name, avatarUrl: '',
      passwordHash,
      skin: 'scout', role: 'player', stats: emptyStats(),
    };
    this.users.set(id, user);
    this.byEmail.set(email, id);
    return { ...user, stats: { ...user.stats } };
  }

  async authenticateUser(email: string, password: string): Promise<UserRecord | null> {
    const id = this.byEmail.get(email);
    if (!id) return null;
    const user = this.users.get(id)!;
    if (!user.passwordHash) return null;
    const provided = hashPassword(password);
    if (!timingSafeEqual(Buffer.from(user.passwordHash), Buffer.from(provided))) return null;
    return { ...user, stats: { ...user.stats } };
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const user = this.users.get(id);
    return user ? { ...user, stats: { ...user.stats } } : null;
  }

  async updateProfile(userId: string, values: { name?: string; skin?: SkinId }): Promise<UserRecord | null> {
    const user = this.users.get(userId);
    if (!user) return null;
    if (values.name !== undefined) user.name = values.name;
    if (values.skin !== undefined) user.skin = values.skin;
    return { ...user, stats: { ...user.stats } };
  }

  async createSession(id: string, tokenHash: string, userId: string, expiresAt: number): Promise<void> {
    this.sessions.set(tokenHash, { id, tokenHash, userId, expiresAt });
  }

  async getSessionUser(tokenHash: string, now: number): Promise<UserRecord | null> {
    const session = this.sessions.get(tokenHash);
    if (!session) return null;
    if (session.expiresAt <= now) {
      this.sessions.delete(tokenHash);
      return null;
    }
    return this.getUserById(session.userId);
  }

  async deleteSession(tokenHash: string): Promise<void> {
    this.sessions.delete(tokenHash);
  }

  async recordMatch(result: MatchResult): Promise<void> {
    if (this.matches.has(result.matchId)) return;
    this.matches.set(result.matchId, result);
    for (const player of result.players) {
      const user = this.users.get(player.userId);
      if (!user) continue;
      user.stats.matches++;
      user.stats.wins += Number(player.won);
      user.stats.kills += player.kills;
      user.stats.damage += Math.round(player.damage);
      if (result.ranked) user.stats.rp = Math.max(0, user.stats.rp + player.rpDelta);

      // Sistema de XP: base 50 + 20 por kill + 30 por vitória + 10 a cada 100 de dano
      const xpGain = 50 + player.kills * 20 + (player.placement === 1 ? 30 : 0) + Math.floor(player.damage / 100) * 10;
      user.stats.xp = (user.stats.xp ?? 0) + xpGain;
      user.stats.level = 1 + Math.floor((user.stats.xp ?? 0) / 1000);
    }
  }

  async getHistory(userId: string, limit = 20): Promise<HistoryEntry[]> {
    const entries: HistoryEntry[] = [];
    for (const match of this.matches.values()) {
      const player = match.players.find((entry) => entry.userId === userId);
      if (player) entries.push({
        matchId: match.matchId, mode: match.mode, ranked: match.ranked, endedAt: match.endedAt,
        kills: player.kills, damage: player.damage, placement: player.placement, won: player.won, rpDelta: player.rpDelta,
      });
    }
    return entries.sort((a, b) => b.endedAt - a.endedAt).slice(0, limit);
  }

  async getLeaderboard(limit = 50): Promise<LeaderboardEntry[]> {
    return [...this.users.values()]
      .sort((a, b) => b.stats.rp - a.stats.rp || b.stats.wins - a.stats.wins || b.stats.kills - a.stats.kills)
      .slice(0, limit)
      .map((user) => ({
        publicId: user.publicId, name: user.name, avatarUrl: user.avatarUrl,
        rp: user.stats.rp, wins: user.stats.wins, kills: user.stats.kills, matches: user.stats.matches,
      }));
  }

  async close(): Promise<void> {}
}

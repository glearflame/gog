import { createHash, timingSafeEqual } from 'node:crypto';
import type { HistoryEntry, LeaderboardEntry, MatchResult, PublicUser, SkinId } from '@gog/shared';
import { emptyStats, type AccessibilityPreferencesRecord, type BattlePassRecord, type ChallengeRecord, type Database, type EquipmentSkinRecord, type FriendInviteRecord, type FriendRecord, type LanguagePreferenceRecord, type PushNotificationRecord, type ReplayMomentRecord, type SeasonalEventRecord, type SessionRecord, type ThemePreferenceRecord, type TrainingRecord, type TutorialRecord, type UserIdentity, type UserRecord } from './types.js';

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

  // Cache de leaderboard: armazena resultado por 30 segundos para reduzir carga
  private leaderboardCache: { data: LeaderboardEntry[]; expiresAt: number } | null = null;

  async getLeaderboard(limit = 50): Promise<LeaderboardEntry[]> {
    const now = Date.now();
    if (this.leaderboardCache && this.leaderboardCache.expiresAt > now) {
      return this.leaderboardCache.data.slice(0, limit);
    }

    const data = [...this.users.values()]
      .sort((a, b) => b.stats.rp - a.stats.rp || b.stats.wins - a.stats.wins || b.stats.kills - a.stats.kills)
      .slice(0, limit)
      .map((user) => ({
        publicId: user.publicId, name: user.name, avatarUrl: user.avatarUrl,
        rp: user.stats.rp, wins: user.stats.wins, kills: user.stats.kills, matches: user.stats.matches,
      }));

    // Cache por 30 segundos
    this.leaderboardCache = { data, expiresAt: now + 30_000 };
    return data;
  }

  private challenges = new Map<string, ChallengeRecord[]>();

  async getChallenges(userId: string): Promise<ChallengeRecord[]> {
    const existing = this.challenges.get(userId);
    if (existing) return existing;

    // Gera desafios diários/semanais para o usuário
    const now = Date.now();
    const dailyExpiry = now + 24 * 60 * 60 * 1000;
    const weeklyExpiry = now + 7 * 24 * 60 * 60 * 1000;

    const generated: ChallengeRecord[] = [
      { id: `${userId}-daily-kills`, userId, name: 'Caçador', description: 'Elimine 5 jogadores hoje', type: 'kills', target: 5, progress: 0, rewardRp: 25, rewardXp: 100, period: 'daily', completed: false, expiresAt: dailyExpiry },
      { id: `${userId}-daily-wins`, userId, name: 'Vencedor', description: 'Vença 1 partida hoje', type: 'wins', target: 1, progress: 0, rewardRp: 40, rewardXp: 150, period: 'daily', completed: false, expiresAt: dailyExpiry },
      { id: `${userId}-daily-damage`, userId, name: 'Dano bruto', description: 'Cause 500 de dano hoje', type: 'damage', target: 500, progress: 0, rewardRp: 30, rewardXp: 120, period: 'daily', completed: false, expiresAt: dailyExpiry },
      { id: `${userId}-weekly-kills`, userId, name: 'Caçador semanal', description: 'Elimine 25 jogadores esta semana', type: 'kills', target: 25, progress: 0, rewardRp: 100, rewardXp: 400, period: 'weekly', completed: false, expiresAt: weeklyExpiry },
      { id: `${userId}-weekly-wins`, userId, name: 'Campeão semanal', description: 'Vença 5 partidas esta semana', type: 'wins', target: 5, progress: 0, rewardRp: 200, rewardXp: 600, period: 'weekly', completed: false, expiresAt: weeklyExpiry },
      { id: `${userId}-weekly-matches`, userId, name: 'Dedicado', description: 'Jogue 10 partidas esta semana', type: 'matches', target: 10, progress: 0, rewardRp: 80, rewardXp: 300, period: 'weekly', completed: false, expiresAt: weeklyExpiry },
    ];

    this.challenges.set(userId, generated);
    return generated;
  }

  async updateChallengeProgress(userId: string, challengeId: string, progress: number, completed: boolean): Promise<void> {
    const challenges = this.challenges.get(userId);
    if (!challenges) return;
    const challenge = challenges.find((c) => c.id === challengeId);
    if (!challenge) return;
    challenge.progress = progress;
    challenge.completed = completed;
  }

  private battlePasses = new Map<string, BattlePassRecord>();

  async getBattlePass(userId: string): Promise<BattlePassRecord> {
    const existing = this.battlePasses.get(userId);
    if (existing) return existing;
    const initial: BattlePassRecord = {
      userId,
      season: 'S1',
      currentLevel: 1,
      currentXp: 0,
      premiumUnlocked: false,
    };
    this.battlePasses.set(userId, initial);
    return initial;
  }

  async updateBattlePass(userId: string, currentLevel: number, currentXp: number, premiumUnlocked: boolean): Promise<void> {
    const pass = this.battlePasses.get(userId);
    if (!pass) return;
    pass.currentLevel = currentLevel;
    pass.currentXp = currentXp;
    pass.premiumUnlocked = premiumUnlocked;
  }

  private activeEvent: SeasonalEventRecord | null = {
    id: 'event-winter-2026',
    name: 'Inverno na Arena',
    description: 'Zona mais rápida e armas lendárias em dobro!',
    theme: 'winter',
    active: true,
    startsAt: Date.now() - 86400000,
    endsAt: Date.now() + 7 * 86400000,
    rules: {
      zoneSpeed: 'fast',
      weaponRarity: 'legendary',
      specialWeapons: true,
      respawnEnabled: false,
      doubleXp: true,
    },
    rewards: {
      rp: 50,
      xp: 200,
      skin: 'winter-scout',
    },
  };

  async getActiveEvent(): Promise<SeasonalEventRecord | null> {
    return this.activeEvent;
  }

  async createBackup(): Promise<string> {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    return `backup-${timestamp}`;
  }

  async listBackups(): Promise<Array<{ id: string; createdAt: string; size: number }>> {
    return [];
  }

  async restoreBackup(backupId: string): Promise<boolean> {
    return true;
  }

  private replayMoments = new Map<string, ReplayMomentRecord[]>();

  async getReplay(matchId: string): Promise<ReplayMomentRecord[]> {
    return this.replayMoments.get(matchId) ?? [];
  }

  async saveReplayMoment(moment: ReplayMomentRecord): Promise<void> {
    const moments = this.replayMoments.get(moment.matchId) ?? [];
    moments.push(moment);
    this.replayMoments.set(moment.matchId, moments);
  }

  private userSkins = new Map<string, EquipmentSkinRecord[]>();

  async getUserSkins(userId: string): Promise<EquipmentSkinRecord[]> {
    return this.userSkins.get(userId) ?? [];
  }

  async equipSkin(userId: string, skinId: string, category: EquipmentSkinRecord['category']): Promise<void> {
    const skins = this.userSkins.get(userId) ?? [];
    // Desequipa todas as skins da mesma categoria
    for (const skin of skins) {
      if (skin.category === category) skin.equipped = false;
    }
    // Equipa a nova skin
    const newSkin: EquipmentSkinRecord = {
      id: `${userId}-${category}-${skinId}`,
      userId,
      category,
      skinId,
      equipped: true,
      unlockedAt: Date.now(),
    };
    skins.push(newSkin);
    this.userSkins.set(userId, skins);
  }

  private tutorials = new Map<string, TutorialRecord>();

  async getTutorial(userId: string): Promise<TutorialRecord | null> {
    return this.tutorials.get(userId) ?? null;
  }

  async updateTutorial(userId: string, currentStep: number, completed: boolean): Promise<void> {
    const tutorial: TutorialRecord = {
      userId,
      currentStep,
      completed,
      startedAt: Date.now(),
      completedAt: completed ? Date.now() : null,
    };
    this.tutorials.set(userId, tutorial);
  }

  private trainings = new Map<string, TrainingRecord>();

  async getTraining(userId: string): Promise<TrainingRecord | null> {
    return this.trainings.get(userId) ?? null;
  }

  async updateTraining(userId: string, config: Omit<TrainingRecord, 'userId' | 'startedAt'>): Promise<void> {
    const training: TrainingRecord = {
      userId,
      ...config,
      startedAt: Date.now(),
    };
    this.trainings.set(userId, training);
  }

  private friends = new Map<string, FriendRecord[]>();
  private invites = new Map<string, FriendInviteRecord[]>();

  async getFriends(userId: string): Promise<FriendRecord[]> {
    return this.friends.get(userId) ?? [];
  }

  async addFriend(userId: string, friendId: string): Promise<void> {
    const friends = this.friends.get(userId) ?? [];
    const friend = this.users.get(friendId);
    if (!friend) return;
    const newFriend: FriendRecord = {
      id: `${userId}-${friendId}`,
      userId,
      friendId,
      friendPublicId: friend.publicId,
      friendName: friend.name,
      friendAvatarUrl: friend.avatarUrl,
      status: 'offline',
      lastSeen: Date.now(),
      createdAt: Date.now(),
    };
    friends.push(newFriend);
    this.friends.set(userId, friends);
  }

  async removeFriend(userId: string, friendId: string): Promise<void> {
    const friends = this.friends.get(userId) ?? [];
    this.friends.set(userId, friends.filter((f) => f.friendId !== friendId));
  }

  async getPendingInvites(userId: string): Promise<FriendInviteRecord[]> {
    return this.invites.get(userId) ?? [];
  }

  async sendInvite(invite: Omit<FriendInviteRecord, 'id' | 'createdAt' | 'accepted'>): Promise<void> {
    const invites = this.invites.get(invite.toId) ?? [];
    const newInvite: FriendInviteRecord = {
      ...invite,
      id: `invite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: Date.now(),
      accepted: null,
    };
    invites.push(newInvite);
    this.invites.set(invite.toId, invites);
  }

  async respondInvite(inviteId: string, accepted: boolean): Promise<void> {
    for (const invites of this.invites.values()) {
      const invite = invites.find((i) => i.id === inviteId);
      if (invite) {
        invite.accepted = accepted;
        return;
      }
    }
  }

  private notifications = new Map<string, PushNotificationRecord[]>();

  async getNotifications(userId: string): Promise<PushNotificationRecord[]> {
    return this.notifications.get(userId) ?? [];
  }

  async markNotificationRead(notificationId: string): Promise<void> {
    for (const notifications of this.notifications.values()) {
      const notification = notifications.find((n) => n.id === notificationId);
      if (notification) {
        notification.read = true;
        return;
      }
    }
  }

  async createNotification(notification: Omit<PushNotificationRecord, 'id' | 'createdAt' | 'read'>): Promise<void> {
    const notifications = this.notifications.get(notification.userId) ?? [];
    const newNotification: PushNotificationRecord = {
      ...notification,
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: Date.now(),
      read: false,
    };
    notifications.push(newNotification);
    this.notifications.set(notification.userId, notifications);
  }

  private languagePreferences = new Map<string, LanguagePreferenceRecord>();

  async getLanguagePreference(userId: string): Promise<LanguagePreferenceRecord | null> {
    return this.languagePreferences.get(userId) ?? null;
  }

  async updateLanguagePreference(userId: string, language: 'pt-BR' | 'en' | 'es', autoDetect: boolean): Promise<void> {
    const preference: LanguagePreferenceRecord = {
      userId,
      language,
      autoDetect,
      updatedAt: Date.now(),
    };
    this.languagePreferences.set(userId, preference);
  }

  private themePreferences = new Map<string, ThemePreferenceRecord>();

  async getThemePreference(userId: string): Promise<ThemePreferenceRecord | null> {
    return this.themePreferences.get(userId) ?? null;
  }

  async updateThemePreference(userId: string, mode: 'dark' | 'light' | 'auto', customColors?: ThemePreferenceRecord['customColors']): Promise<void> {
    const preference: ThemePreferenceRecord = {
      userId,
      mode,
      customColors,
      updatedAt: Date.now(),
    };
    this.themePreferences.set(userId, preference);
  }

  private accessibilityPreferences = new Map<string, AccessibilityPreferencesRecord>();

  async getAccessibilityPreferences(userId: string): Promise<AccessibilityPreferencesRecord | null> {
    return this.accessibilityPreferences.get(userId) ?? null;
  }

  async updateAccessibilityPreferences(userId: string, preferences: Omit<AccessibilityPreferencesRecord, 'userId' | 'updatedAt'>): Promise<void> {
    const preference: AccessibilityPreferencesRecord = {
      userId,
      ...preferences,
      updatedAt: Date.now(),
    };
    this.accessibilityPreferences.set(userId, preference);
  }

  async close(): Promise<void> {}
}

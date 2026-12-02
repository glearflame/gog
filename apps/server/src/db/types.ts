import type { GameMode, HistoryEntry, LeaderboardEntry, MatchResult, PublicUser, SkinId, UserStats } from '@gog/shared';

export interface UserRecord extends PublicUser {
  email: string | null;
  passwordHash: string | null;
}

export interface UserIdentity {
  email: string;
  name: string;
  avatarUrl: string;
  passwordHash?: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  expiresAt: number;
}

export interface ChallengeRecord {
  id: string;
  userId: string;
  name: string;
  description: string;
  type: 'kills' | 'wins' | 'damage' | 'matches' | 'placement';
  target: number;
  progress: number;
  rewardRp: number;
  rewardXp: number;
  period: 'daily' | 'weekly';
  completed: boolean;
  expiresAt: number;
}

export interface BattlePassRecord {
  userId: string;
  season: string;
  currentLevel: number;
  currentXp: number;
  premiumUnlocked: boolean;
}

export interface SeasonalEventRecord {
  id: string;
  name: string;
  description: string;
  theme: string;
  active: boolean;
  startsAt: number;
  endsAt: number;
  rules: {
    zoneSpeed?: 'normal' | 'fast' | 'veryfast';
    weaponRarity?: 'common' | 'rare' | 'epic' | 'legendary';
    specialWeapons?: boolean;
    respawnEnabled?: boolean;
    doubleXp?: boolean;
  };
  rewards: {
    rp: number;
    xp: number;
    skin?: string;
  };
}

// Replay de partidas: momento-chave da partida para replay
export interface ReplayMomentRecord {
  id: string;
  matchId: string;
  at: number;
  type: 'kill' | 'death' | 'zone' | 'loot' | 'build' | 'win';
  playerId: string;
  playerName: string;
  details: string;
  position: { x: number; y: number; z: number };
}

// Skins personalizáveis por equipamento: visual de equipamento do usuário
export interface EquipmentSkinRecord {
  id: string;
  userId: string;
  category: 'weapon' | 'character' | 'building' | 'emote';
  skinId: string;
  equipped: boolean;
  unlockedAt: number;
}

// Tutorial interativo: progresso do tutorial do jogador
export interface TutorialRecord {
  userId: string;
  currentStep: number;
  completed: boolean;
  startedAt: number;
  completedAt: number | null;
}

// Modo treino offline com bots: configuração de treino offline do usuário
export interface TrainingRecord {
  userId: string;
  botCount: number;
  difficulty: 'easy' | 'medium' | 'hard';
  mapSize: number;
  zoneEnabled: boolean;
  lootEnabled: boolean;
  playerKills: number;
  playerDeaths: number;
  startedAt: number;
}

// Sistema de amigos e convites: amigo do usuário
export interface FriendRecord {
  id: string;
  userId: string;
  friendId: string;
  friendPublicId: string;
  friendName: string;
  friendAvatarUrl: string;
  status: 'online' | 'offline' | 'playing' | 'lobby';
  lastSeen: number;
  createdAt: number;
}

// Sistema de amigos e convites: convite para sala
export interface FriendInviteRecord {
  id: string;
  fromId: string;
  fromName: string;
  toId: string;
  roomCode: string;
  roomName: string;
  mode: GameMode;
  createdAt: number;
  accepted: boolean | null;
}

// Notificações push: notificação para eventos importantes
export interface PushNotificationRecord {
  id: string;
  userId: string;
  type: 'match_found' | 'match_start' | 'match_end' | 'challenge_complete' | 'level_up' | 'friend_online' | 'invite_received';
  title: string;
  message: string;
  data: Record<string, unknown> | undefined;
  read: boolean;
  createdAt: number;
}

// Suporte a múltiplos idiomas: preferência de idioma do usuário
export interface LanguagePreferenceRecord {
  userId: string;
  language: 'pt-BR' | 'en' | 'es';
  autoDetect: boolean;
  updatedAt: number;
}

// Tema escuro/claro personalizável: preferência de tema do usuário
export interface ThemePreferenceRecord {
  userId: string;
  mode: 'dark' | 'light' | 'auto';
  customColors: {
    primary: string;
    secondary: string;
    accent: string;
  } | undefined;
  updatedAt: number;
}

// Acessibilidade: preferências de acessibilidade do usuário
export interface AccessibilityPreferencesRecord {
  userId: string;
  screenReader: boolean;
  highContrast: boolean;
  largeText: boolean;
  reducedMotion: boolean;
  keyboardShortcuts: boolean;
  updatedAt: number;
}

export interface Database {
  readonly persistent: boolean;
  findOrCreateUser(identity: UserIdentity, id: string, publicId: string): Promise<UserRecord>;
  createUser(email: string, passwordHash: string, name: string, id: string, publicId: string): Promise<UserRecord>;
  authenticateUser(email: string, password: string): Promise<UserRecord | null>;
  getUserById(id: string): Promise<UserRecord | null>;
  updateProfile(userId: string, values: { name?: string; skin?: SkinId }): Promise<UserRecord | null>;
  createSession(id: string, tokenHash: string, userId: string, expiresAt: number): Promise<void>;
  getSessionUser(tokenHash: string, now: number): Promise<UserRecord | null>;
  deleteSession(tokenHash: string): Promise<void>;
  recordMatch(result: MatchResult): Promise<void>;
  getHistory(userId: string, limit?: number): Promise<HistoryEntry[]>;
  getLeaderboard(limit?: number): Promise<LeaderboardEntry[]>;
  getChallenges(userId: string): Promise<ChallengeRecord[]>;
  updateChallengeProgress(userId: string, challengeId: string, progress: number, completed: boolean): Promise<void>;
  getBattlePass(userId: string): Promise<BattlePassRecord>;
  updateBattlePass(userId: string, currentLevel: number, currentXp: number, premiumUnlocked: boolean): Promise<void>;
  getActiveEvent(): Promise<SeasonalEventRecord | null>;
  createBackup(): Promise<string>;
  listBackups(): Promise<Array<{ id: string; createdAt: string; size: number }>>;
  restoreBackup(backupId: string): Promise<boolean>;
  getReplay(matchId: string): Promise<ReplayMomentRecord[]>;
  saveReplayMoment(moment: ReplayMomentRecord): Promise<void>;
  getUserSkins(userId: string): Promise<EquipmentSkinRecord[]>;
  equipSkin(userId: string, skinId: string, category: EquipmentSkinRecord['category']): Promise<void>;
  getTutorial(userId: string): Promise<TutorialRecord | null>;
  updateTutorial(userId: string, currentStep: number, completed: boolean): Promise<void>;
  getTraining(userId: string): Promise<TrainingRecord | null>;
  updateTraining(userId: string, config: Omit<TrainingRecord, 'userId' | 'startedAt'>): Promise<void>;
  getFriends(userId: string): Promise<FriendRecord[]>;
  addFriend(userId: string, friendId: string): Promise<void>;
  removeFriend(userId: string, friendId: string): Promise<void>;
  getPendingInvites(userId: string): Promise<FriendInviteRecord[]>;
  sendInvite(invite: Omit<FriendInviteRecord, 'id' | 'createdAt' | 'accepted'>): Promise<void>;
  respondInvite(inviteId: string, accepted: boolean): Promise<void>;
  getNotifications(userId: string): Promise<PushNotificationRecord[]>;
  markNotificationRead(notificationId: string): Promise<void>;
  createNotification(notification: Omit<PushNotificationRecord, 'id' | 'createdAt' | 'read'>): Promise<void>;
  getLanguagePreference(userId: string): Promise<LanguagePreferenceRecord | null>;
  updateLanguagePreference(userId: string, language: 'pt-BR' | 'en' | 'es', autoDetect: boolean): Promise<void>;
  getThemePreference(userId: string): Promise<ThemePreferenceRecord | null>;
  updateThemePreference(userId: string, mode: 'dark' | 'light' | 'auto', customColors?: ThemePreferenceRecord['customColors']): Promise<void>;
  getAccessibilityPreferences(userId: string): Promise<AccessibilityPreferencesRecord | null>;
  updateAccessibilityPreferences(userId: string, preferences: Omit<AccessibilityPreferencesRecord, 'userId' | 'updatedAt'>): Promise<void>;
  close(): Promise<void>;
}

export const emptyStats = (): UserStats => ({ matches: 0, wins: 0, kills: 0, damage: 0, rp: 0, xp: 0, level: 1 });

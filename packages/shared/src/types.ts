export type GameMode = 'solo' | 'duo' | 'squad' | 'lastteam' | 'capture' | 'deathmatch';
export type RoomVisibility = 'public' | 'private';
export type RoomStatus = 'waiting' | 'countdown' | 'playing';
export type SkinId = 'scout' | 'forest' | 'ocean' | 'ember';
export type GunId = 'carbine' | 'shotgun' | 'smg' | 'sniper';
export type ActiveWeapon = 'fists' | GunId;

// Skins personalizáveis por equipamento: diferentes visuais para armas, personagem, construções
export interface EquipmentSkin {
  id: string;
  name: string;
  category: 'weapon' | 'character' | 'building' | 'emote';
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  unlockedBy: 'default' | 'level' | 'challenge' | 'battlepass' | 'purchase';
  requiredLevel?: number;
  visual: {
    primaryColor: number;
    secondaryColor: number;
    accentColor: number;
    emissive?: boolean;
  };
}

// Skins personalizáveis por equipamento: visual de arma
export interface WeaponSkin {
  gunId: GunId;
  skinId: string;
  name: string;
  visual: EquipmentSkin['visual'];
}

// Skins personalizáveis por equipamento: visual de personagem
export interface CharacterSkin {
  skinId: SkinId;
  name: string;
  visual: EquipmentSkin['visual'];
}

// Skins personalizáveis por equipamento: visual de construção
export interface BuildingSkin {
  skinId: string;
  name: string;
  visual: EquipmentSkin['visual'];
}

export interface UserStats {
  matches: number;
  wins: number;
  kills: number;
  damage: number;
  rp: number;
  xp?: number;
  level?: number;
}

export interface PublicUser {
  id: string;
  publicId: string;
  name: string;
  avatarUrl: string;
  skin: SkinId;
  role: 'player' | 'admin';
  stats: UserStats;
}

export interface RoomMember {
  id: string;
  publicId: string;
  name: string;
  avatarUrl: string;
  skin: SkinId;
}

export interface RoomState {
  code: string;
  name: string;
  visibility: RoomVisibility;
  mode: GameMode;
  status: RoomStatus;
  hostId: string;
  members: RoomMember[];
  maxPlayers: 8;
  matchmaking: boolean;
  ranked: boolean;
  countdownEndsAt: number | null;
  createdAt: number;
}

export interface RoomListItem {
  code: string;
  name: string;
  mode: GameMode;
  players: number;
  maxPlayers: 8;
  matchmaking: boolean;
}

export interface PresencePlayer {
  id: string;
  publicId: string;
  name: string;
  avatarUrl: string;
  status: 'lobby' | 'room' | 'playing';
}

export interface PlayerSnapshot {
  id: string;
  name: string;
  skin: SkinId;
  team: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  connected: boolean;
  phase: 'drop' | 'ground';
  activeWeapon: ActiveWeapon;
  gun: GunId | null;
  ammo: number;
  reserve: number;
  kits: number;
  walls: number;
  crouched: boolean;
  kills: number;
  inputSeq: number;
  spectator: boolean | undefined;
  downed: boolean | undefined;
  rarity: WeaponRarity | undefined;
}

export interface ZoneSnapshot {
  radius: number;
  phase: 'waiting' | 'shrinking' | 'closed';
  timeLeft: number;
}

export type WeaponRarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface LootSnapshot {
  id: number;
  kind: 'weapon' | 'medkit' | 'ammo';
  gun: GunId | null;
  x: number;
  y: number;
  z: number;
  active: boolean;
  rarity?: WeaponRarity;
}

export interface BuildSnapshot {
  id: number;
  ownerId: string;
  x: number;
  z: number;
  w: number;
  h: number;
  d: number;
  hp: number;
}

export interface MatchStart {
  matchId: string;
  roomCode: string;
  mode: GameMode;
  ranked: boolean;
  seed: number;
  tickRate: number;
  startedAt: number;
  players: PlayerSnapshot[];
}

export interface MatchSnapshot {
  tick: number;
  serverTime: number;
  elapsed: number;
  players: PlayerSnapshot[];
  zone: ZoneSnapshot;
  loot: LootSnapshot[];
  builds: BuildSnapshot[];
  delta: boolean | undefined;
}

export interface ShotEvent {
  shooterId: string;
  origin: [number, number, number];
  end: [number, number, number];
  targetId: string | null;
  damage: number;
  killed: boolean;
  headshot: boolean;
}

export interface MatchResultPlayer {
  userId: string;
  name: string;
  team: number;
  kills: number;
  damage: number;
  placement: number;
  won: boolean;
  rpDelta: number;
}

export interface MatchResult {
  matchId: string;
  roomCode: string;
  mode: GameMode;
  ranked: boolean;
  startedAt: number;
  endedAt: number;
  players: MatchResultPlayer[];
}

// Acessibilidade: preferências de acessibilidade do usuário
export interface AccessibilityPreferences {
  userId: string;
  screenReader: boolean;
  highContrast: boolean;
  largeText: boolean;
  reducedMotion: boolean;
  keyboardShortcuts: boolean;
  updatedAt: number;
}

// Tema escuro/claro personalizável: tema do usuário
export type ThemeMode = 'dark' | 'light' | 'auto';

// Tema escuro/claro personalizável: preferência de tema do usuário
export interface ThemePreference {
  userId: string;
  mode: ThemeMode;
  customColors?: {
    primary: string;
    secondary: string;
    accent: string;
  };
  updatedAt: number;
}

// Suporte a múltiplos idiomas: idioma suportado pelo jogo
export type SupportedLanguage = 'pt-BR' | 'en' | 'es';

// Suporte a múltiplos idiomas: traduções de strings do jogo
export interface GameTranslations {
  [key: string]: {
    [K in SupportedLanguage]: string;
  };
}

// Suporte a múltiplos idiomas: preferência de idioma do usuário
export interface LanguagePreference {
  userId: string;
  language: SupportedLanguage;
  autoDetect: boolean;
  updatedAt: number;
}

// Notificações push: notificação para eventos importantes
export interface PushNotification {
  id: string;
  userId: string;
  type: 'match_found' | 'match_start' | 'match_end' | 'challenge_complete' | 'level_up' | 'friend_online' | 'invite_received';
  title: string;
  message: string;
  data?: Record<string, unknown>;
  read: boolean;
  createdAt: number;
}

// Notificações push: lista de notificações do usuário
export interface NotificationList {
  notifications: PushNotification[];
  unreadCount: number;
}

// Notificações push: preferências de notificação do usuário
export interface NotificationPreferences {
  matchFound: boolean;
  matchStart: boolean;
  matchEnd: boolean;
  challengeComplete: boolean;
  levelUp: boolean;
  friendOnline: boolean;
  inviteReceived: boolean;
}

// Sistema de amigos e convites: amigos do usuário
export interface Friend {
  id: string;
  publicId: string;
  name: string;
  avatarUrl: string;
  status: 'online' | 'offline' | 'playing' | 'lobby';
  lastSeen: number;
}

// Sistema de amigos e convites: convite para sala
export interface FriendInvite {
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

// Sistema de amigos e convites: lista de amigos do usuário
export interface FriendList {
  friends: Friend[];
  pendingInvites: FriendInvite[];
  onlineCount: number;
}

// Modo treino offline com bots: praticar contra IA sem precisar de conexão
export interface BotConfig {
  id: string;
  name: string;
  difficulty: 'easy' | 'medium' | 'hard';
  skin: SkinId;
  weapon: GunId | null;
  position: { x: number; y: number; z: number };
  behavior: {
    moveSpeed: number;
    reactionTime: number;
    accuracy: number;
    aggression: number;
  };
}

// Modo treino offline com bots: bot com IA básica para treino
export interface TrainingBot extends BotConfig {
  hp: number;
  alive: boolean;
  targetId: string | null;
  lastFire: number;
  kills: number;
  deaths: number;
}

// Modo treino offline com bots: configuração de treino offline
export interface TrainingConfig {
  botCount: number;
  difficulty: 'easy' | 'medium' | 'hard';
  mapSize: number;
  zoneEnabled: boolean;
  lootEnabled: boolean;
}

// Modo treino offline com bots: estado do treino offline
export interface TrainingState {
  config: TrainingConfig;
  bots: TrainingBot[];
  playerKills: number;
  playerDeaths: number;
  startedAt: number;
  active: boolean;
}

// Tutorial interativo: passo a passo para novos jogadores
export interface TutorialStep {
  id: number;
  title: string;
  description: string;
  action: string;
  key?: string;
  completed: boolean;
}

// Tutorial interativo: estado do tutorial do jogador
export interface TutorialState {
  currentStep: number;
  steps: TutorialStep[];
  completed: boolean;
  startedAt: number;
}

// Tutorial interativo: passos do tutorial guiado
export const TUTORIAL_STEPS: TutorialStep[] = [
  { id: 1, title: 'Bem-vindo ao GoG Battle Royale', description: 'Aprenda os controles básicos para sobreviver na arena.', action: 'Pressione qualquer tecla para continuar', completed: false },
  { id: 2, title: 'Movimento', description: 'Use WASD para se mover pelo mapa. A zona segura é sua amiga!', action: 'Mova-se com WASD', key: 'WASD', completed: false },
  { id: 3, title: 'Mira', description: 'Use o mouse para mirar e atirar nos inimigos.', action: 'Mire com o mouse', key: 'Mouse', completed: false },
  { id: 4, title: 'Atirar', description: 'Clique para atirar. Armas têm munição limitada!', action: 'Atire com clique esquerdo', key: 'Clique', completed: false },
  { id: 5, title: 'Pular', description: 'Use espaço para pular e evitar obstáculos.', action: 'Pule com espaço', key: 'Espaço', completed: false },
  { id: 6, title: 'Recarregar', description: 'Pressione R para recarregar sua arma.', action: 'Recarregue com R', key: 'R', completed: false },
  { id: 7, title: 'Kit médico', description: 'Use Q para usar kit médico e recuperar HP.', action: 'Use kit com Q', key: 'Q', completed: false },
  { id: 8, title: 'Construir', description: 'Pressione B para construir paredes e se proteger.', action: 'Construa com B', key: 'B', completed: false },
  { id: 9, title: 'Armas', description: 'Use 1 e 2 para trocar entre armas e punhos.', action: 'Troque de arma com 1/2', key: '1/2', completed: false },
  { id: 10, title: 'Reviver aliados', description: 'Pressione E perto de um aliado caído para reviver.', action: 'Reviva com E', key: 'E', completed: false },
  { id: 11, title: 'Câmera', description: 'Use V para alternar entre primeira e terceira pessoa.', action: 'Mude câmera com V', key: 'V', completed: false },
  { id: 12, title: 'Zona segura', description: 'Fique dentro da zona segura. Fora dela, você toma dano!', action: 'Fique dentro da zona', completed: false },
  { id: 13, title: 'Sobreviver', description: 'Seja o último sobrevivente. Boa sorte!', action: 'Sobreviva e vença!', completed: false },
];

// Replay de partidas: assistir aos melhores momentos da última partida
export interface MatchReplay {
  matchId: string;
  roomCode: string;
  mode: GameMode;
  startedAt: number;
  endedAt: number;
  duration: number;
  keyMoments: ReplayMoment[];
}

// Replay de partidas: momento-chave da partida (kill, vitória, zona, etc)
export interface ReplayMoment {
  at: number;
  type: 'kill' | 'death' | 'zone' | 'loot' | 'build' | 'win';
  playerId: string;
  playerName: string;
  details: string;
  position: { x: number; y: number; z: number };
}

export interface HistoryEntry {
  matchId: string;
  mode: GameMode;
  ranked: boolean;
  endedAt: number;
  kills: number;
  damage: number;
  placement: number;
  won: boolean;
  rpDelta: number;
}

export interface Challenge {
  id: string;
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

export interface BattlePassTier {
  level: number;
  name: string;
  rewardType: 'skin' | 'rp' | 'xp' | 'emote' | 'title';
  rewardValue: string;
  premium: boolean;
}

export interface BattlePass {
  season: string;
  currentLevel: number;
  currentXp: number;
  tiers: BattlePassTier[];
  premiumUnlocked: boolean;
}

export interface SeasonalEvent {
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

export interface LeaderboardEntry {
  publicId: string;
  name: string;
  avatarUrl: string;
  rp: number;
  wins: number;
  kills: number;
  matches: number;
}

export type ServerMessage =
  | { type: 'hello'; user: PublicUser; serverTime: number }
  | { type: 'presence'; online: number; players: PresencePlayer[] }
  | { type: 'room.list'; rooms: RoomListItem[] }
  | { type: 'room.state'; room: RoomState | null }
  | { type: 'room.invite'; from: { name: string; publicId: string }; code: string; roomName: string; mode: GameMode }
  | { type: 'match.start'; match: MatchStart }
  | { type: 'match.snapshot'; snapshot: MatchSnapshot }
  | { type: 'match.shot'; shot: ShotEvent }
  | { type: 'match.end'; result: MatchResult }
  | { type: 'match.notice'; message: string }
  | { type: 'match.chat'; from: { id: string; name: string }; text: string; team: number; at: number }
  | { type: 'notice'; level: 'info' | 'success' | 'error'; message: string }
  | { type: 'ping'; at: number };

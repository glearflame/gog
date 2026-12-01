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

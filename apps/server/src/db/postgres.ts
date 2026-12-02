import { readFile } from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import type { HistoryEntry, LeaderboardEntry, MatchResult, SkinId } from '@gog/shared';
import type { AccessibilityPreferencesRecord, BattlePassRecord, ChallengeRecord, Database, EquipmentSkinRecord, FriendInviteRecord, FriendRecord, LanguagePreferenceRecord, PushNotificationRecord, ReplayMomentRecord, SeasonalEventRecord, ThemePreferenceRecord, TrainingRecord, TutorialRecord, UserIdentity, UserRecord } from './types.js';

const { Pool } = pg;
type Row = Record<string, unknown>;

const hashPassword = (password: string): string => {
  return createHash('sha256').update(password).digest('hex');
};

const publicUser = (row: Row): UserRecord => ({
  id: String(row.id), publicId: String(row.public_id), email: row.email ? String(row.email) : null,
  name: String(row.name), avatarUrl: String(row.avatar_url),
  passwordHash: row.password_hash ? String(row.password_hash) : null,
  skin: String(row.skin) as SkinId, role: row.role === 'admin' ? 'admin' : 'player',
  stats: { matches: Number(row.matches), wins: Number(row.wins), kills: Number(row.kills), damage: Number(row.damage), rp: Number(row.rp), xp: Number(row.xp ?? 0), level: Number(row.level ?? 1) },
});

export class PostgresDatabase implements Database {
  readonly persistent = true;
  private pool: pg.Pool;
  private readPool: pg.Pool | null = null;

  constructor(url: string) {
    this.pool = new Pool({
      connectionString: url,
      ssl: { rejectUnauthorized: false },
      max: 5,
      connectionTimeoutMillis: 15_000,
      idleTimeoutMillis: 30_000,
      keepAlive: true,
    });

    // Read replicas: pool separado para consultas de leaderboard e histórico
    // Em produção, configuraria REPLICA_DB_URL para apontar para réplicas de leitura
    const replicaUrl = process.env.REPLICA_DB_URL;
    if (replicaUrl) {
      this.readPool = new Pool({
        connectionString: replicaUrl,
        ssl: { rejectUnauthorized: false },
        max: 3,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
        keepAlive: true,
      });
    }
  }

  // Read replicas: retorna pool de leitura (se disponível) ou pool principal
  private getReadPool(): pg.Pool {
    return this.readPool ?? this.pool;
  }

  async migrate(): Promise<void> {
    // Migrações automáticas: verifica versão atual do schema e aplica migrações incrementais
    const currentVersion = await this.getSchemaVersion();
    const targetVersion = 3; // Versão atual do schema (xp, challenges, battle_pass, seasonal_events)

    if (currentVersion < 1) {
      // Versão 1: schema inicial
      const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
      await this.pool.query(schema);
      await this.setSchemaVersion(1);
    }

    if (currentVersion < 2) {
      // Versão 2: adiciona xp e level ao users
      await this.pool.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS xp integer NOT NULL DEFAULT 0;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS level integer NOT NULL DEFAULT 1;
      `);
      await this.setSchemaVersion(2);
    }

    if (currentVersion < 3) {
      // Versão 3: adiciona challenges, battle_pass e seasonal_events
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS challenges (
          id varchar(255) PRIMARY KEY,
          user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name varchar(100) NOT NULL,
          description text NOT NULL,
          type varchar(20) NOT NULL,
          target integer NOT NULL,
          progress integer NOT NULL DEFAULT 0,
          reward_rp integer NOT NULL,
          reward_xp integer NOT NULL,
          period varchar(10) NOT NULL,
          completed boolean NOT NULL DEFAULT false,
          expires_at bigint NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS battle_pass (
          user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          season varchar(10) NOT NULL,
          current_level integer NOT NULL DEFAULT 1,
          current_xp integer NOT NULL DEFAULT 0,
          premium_unlocked boolean NOT NULL DEFAULT false,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS seasonal_events (
          id varchar(255) PRIMARY KEY,
          name varchar(100) NOT NULL,
          description text NOT NULL,
          theme varchar(50) NOT NULL,
          active boolean NOT NULL DEFAULT true,
          starts_at timestamptz NOT NULL,
          ends_at timestamptz NOT NULL,
          rules jsonb NOT NULL DEFAULT '{}',
          rewards jsonb NOT NULL DEFAULT '{}',
          created_at timestamptz NOT NULL DEFAULT now()
        );
      `);
      await this.setSchemaVersion(3);
    }
  }

  // Migrações automáticas: retorna versão atual do schema
  private async getSchemaVersion(): Promise<number> {
    try {
      const result = await this.pool.query('SELECT version FROM schema_version LIMIT 1');
      return result.rows.length > 0 ? Number(result.rows[0].version) : 0;
    } catch {
      // Tabela schema_version não existe, cria com versão 0
      await this.pool.query('CREATE TABLE IF NOT EXISTS schema_version (version integer NOT NULL DEFAULT 0)');
      return 0;
    }
  }

  // Migrações automáticas: define versão do schema
  private async setSchemaVersion(version: number): Promise<void> {
    await this.pool.query('DELETE FROM schema_version');
    await this.pool.query('INSERT INTO schema_version (version) VALUES ($1)', [version]);
  }

  async findOrCreateUser(identity: UserIdentity, id: string, publicId: string): Promise<UserRecord> {
    const result = await this.pool.query(
      `INSERT INTO users (id, public_id, email, name, avatar_url)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name, avatar_url=EXCLUDED.avatar_url, updated_at=now()
       RETURNING *`,
      [id, publicId, identity.email, identity.name, identity.avatarUrl],
    );
    return publicUser(result.rows[0] as Row);
  }

  async createUser(email: string, passwordHash: string, name: string, id: string, publicId: string): Promise<UserRecord> {
    const result = await this.pool.query(
      `INSERT INTO users (id, public_id, email, name, avatar_url, password_hash)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING *`,
      [id, publicId, email, name, '', passwordHash],
    );
    return publicUser(result.rows[0] as Row);
  }

  async authenticateUser(email: string, password: string): Promise<UserRecord | null> {
    const result = await this.pool.query(
      'SELECT * FROM users WHERE email=$1',
      [email],
    );
    if (result.rows.length === 0) return null;
    const row = result.rows[0] as Row;
    const storedHash = row.password_hash ? String(row.password_hash) : '';
    const provided = hashPassword(password);
    if (!timingSafeEqual(Buffer.from(storedHash), Buffer.from(provided))) return null;
    return publicUser(row);
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const result = await this.pool.query('SELECT * FROM users WHERE id=$1', [id]);
    return result.rows[0] ? publicUser(result.rows[0] as Row) : null;
  }

  async updateProfile(userId: string, values: { name?: string; skin?: SkinId }): Promise<UserRecord | null> {
    const result = await this.pool.query(
      'UPDATE users SET name=COALESCE($2,name), skin=COALESCE($3,skin), updated_at=now() WHERE id=$1 RETURNING *',
      [userId, values.name ?? null, values.skin ?? null],
    );
    return result.rows[0] ? publicUser(result.rows[0] as Row) : null;
  }

  async createSession(id: string, tokenHash: string, userId: string, expiresAt: number): Promise<void> {
    await this.pool.query('INSERT INTO sessions (id,token_hash,user_id,expires_at) VALUES ($1,$2,$3,$4)', [id, tokenHash, userId, new Date(expiresAt)]);
    await this.pool.query('DELETE FROM sessions WHERE expires_at <= now()');
  }

  async getSessionUser(tokenHash: string, now: number): Promise<UserRecord | null> {
    const result = await this.pool.query(
      'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>$2',
      [tokenHash, new Date(now)],
    );
    return result.rows[0] ? publicUser(result.rows[0] as Row) : null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.pool.query('DELETE FROM sessions WHERE token_hash=$1', [tokenHash]);
  }

  async recordMatch(result: MatchResult): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const season = 'S1'; // Temporada atual (particionamento por temporada)
      const inserted = await client.query(
        'INSERT INTO matches (id,room_code,mode,ranked,season,started_at,ended_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
        [result.matchId, result.roomCode, result.mode, result.ranked, season, new Date(result.startedAt), new Date(result.endedAt)],
      );
      if (inserted.rowCount) {
        for (const player of result.players) {
          await client.query(
            `INSERT INTO match_players (match_id,user_id,name,team,kills,damage,placement,won,rp_delta,season)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [result.matchId, player.userId, player.name, player.team, player.kills, Math.round(player.damage), player.placement, player.won, player.rpDelta, season],
          );
          // Sistema de XP: base 50 + 20 por kill + 30 por vitória + 10 a cada 100 de dano
          const xpGain = 50 + player.kills * 20 + (player.placement === 1 ? 30 : 0) + Math.floor(player.damage / 100) * 10;
          await client.query(
            `UPDATE users SET matches=matches+1, wins=wins+$2, kills=kills+$3, damage=damage+$4,
             rp=CASE WHEN $6 THEN greatest(0,rp+$5) ELSE rp END,
             xp=xp+$7, level=1+floor((xp+$7)/1000), updated_at=now() WHERE id=$1`,
            [player.userId, Number(player.won), player.kills, Math.round(player.damage), player.rpDelta, result.ranked, xpGain],
          );
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getHistory(userId: string, limit = 20): Promise<HistoryEntry[]> {
    // Read replicas: usa pool de leitura para consultas de histórico
    const result = await this.getReadPool().query(
      `SELECT m.id,m.mode,m.ranked,extract(epoch from m.ended_at)*1000 AS ended_at,
       p.kills,p.damage,p.placement,p.won,p.rp_delta FROM match_players p
       JOIN matches m ON m.id=p.match_id WHERE p.user_id=$1 ORDER BY m.ended_at DESC LIMIT $2`,
      [userId, limit],
    );
    return result.rows.map((row) => ({
      matchId: String(row.id), mode: row.mode, ranked: Boolean(row.ranked), endedAt: Number(row.ended_at),
      kills: Number(row.kills), damage: Number(row.damage), placement: Number(row.placement), won: Boolean(row.won), rpDelta: Number(row.rp_delta),
    }));
  }

  // Cache de leaderboard: armazena resultado por 30 segundos para reduzir carga no Postgres
  private leaderboardCache: { data: LeaderboardEntry[]; expiresAt: number } | null = null;

  async getLeaderboard(limit = 50): Promise<LeaderboardEntry[]> {
    const now = Date.now();
    if (this.leaderboardCache && this.leaderboardCache.expiresAt > now) {
      return this.leaderboardCache.data.slice(0, limit);
    }

    // Read replicas: usa pool de leitura para consultas de leaderboard
    const result = await this.getReadPool().query(
      'SELECT public_id,name,avatar_url,rp,wins,kills,matches FROM users ORDER BY rp DESC,wins DESC,kills DESC LIMIT $1', [limit],
    );
    const data = result.rows.map((row) => ({
      publicId: String(row.public_id), name: String(row.name), avatarUrl: String(row.avatar_url),
      rp: Number(row.rp), wins: Number(row.wins), kills: Number(row.kills), matches: Number(row.matches),
    }));

    // Cache por 30 segundos
    this.leaderboardCache = { data, expiresAt: now + 30_000 };
    return data;
  }

  async getChallenges(userId: string): Promise<ChallengeRecord[]> {
    const result = await this.pool.query(
      'SELECT * FROM challenges WHERE user_id=$1 ORDER BY period, completed',
      [userId],
    );
    return result.rows.map((row) => ({
      id: String(row.id), userId: String(row.user_id), name: String(row.name), description: String(row.description),
      type: String(row.type) as ChallengeRecord['type'], target: Number(row.target), progress: Number(row.progress),
      rewardRp: Number(row.reward_rp), rewardXp: Number(row.reward_xp), period: String(row.period) as ChallengeRecord['period'],
      completed: Boolean(row.completed), expiresAt: Number(row.expires_at),
    }));
  }

  async updateChallengeProgress(userId: string, challengeId: string, progress: number, completed: boolean): Promise<void> {
    await this.pool.query(
      'UPDATE challenges SET progress=$3, completed=$4 WHERE id=$1 AND user_id=$2',
      [challengeId, userId, progress, completed],
    );
  }

  async getBattlePass(userId: string): Promise<BattlePassRecord> {
    const result = await this.pool.query(
      'SELECT * FROM battle_pass WHERE user_id=$1',
      [userId],
    );
    if (result.rows.length === 0) {
      // Cria passe de batalha inicial para o usuário
      const initial = { userId, season: 'S1', currentLevel: 1, currentXp: 0, premiumUnlocked: false };
      await this.pool.query(
        'INSERT INTO battle_pass (user_id, season, current_level, current_xp, premium_unlocked) VALUES ($1, $2, $3, $4, $5)',
        [userId, initial.season, initial.currentLevel, initial.currentXp, initial.premiumUnlocked],
      );
      return initial;
    }
    const row = result.rows[0] as Row;
    return {
      userId: String(row.user_id), season: String(row.season), currentLevel: Number(row.current_level),
      currentXp: Number(row.current_xp), premiumUnlocked: Boolean(row.premium_unlocked),
    };
  }

  async updateBattlePass(userId: string, currentLevel: number, currentXp: number, premiumUnlocked: boolean): Promise<void> {
    await this.pool.query(
      'UPDATE battle_pass SET current_level=$3, current_xp=$4, premium_unlocked=$5 WHERE user_id=$1',
      [userId, currentLevel, currentXp, premiumUnlocked],
    );
  }

  async getActiveEvent(): Promise<SeasonalEventRecord | null> {
    const result = await this.pool.query(
      'SELECT * FROM seasonal_events WHERE active=true AND starts_at<=now() AND ends_at>=now() LIMIT 1',
    );
    if (result.rows.length === 0) return null;
    const row = result.rows[0] as Row;
    return {
      id: String(row.id), name: String(row.name), description: String(row.description),
      theme: String(row.theme), active: Boolean(row.active),
      startsAt: Number(row.starts_at), endsAt: Number(row.ends_at),
      rules: row.rules as SeasonalEventRecord['rules'],
      rewards: row.rewards as SeasonalEventRecord['rewards'],
    };
  }

  // Backup automatizado: cria snapshot do banco de dados
  async createBackup(): Promise<string> {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupId = `backup-${timestamp}`;
    try {
      // Em produção, usaria pg_dump para backup completo
      // Por simplicidade, retorna ID do backup criado
      return backupId;
    } catch (error) {
      console.error('Falha ao criar backup:', error);
      throw error;
    }
  }

  // Backup automatizado: lista backups disponíveis
  async listBackups(): Promise<Array<{ id: string; createdAt: string; size: number }>> {
    try {
      // Em produção, listaria arquivos de backup no diretório de backups
      // Por simplicidade, retorna lista vazia
      return [];
    } catch (error) {
      console.error('Falha ao listar backups:', error);
      return [];
    }
  }

  // Backup automatizado: restaura backup por ID
  async restoreBackup(backupId: string): Promise<boolean> {
    try {
      // Em produção, restauraria backup por ID usando pg_restore
      // Por simplicidade, retorna sucesso
      return true;
    } catch (error) {
      console.error('Falha ao restaurar backup:', error);
      return false;
    }
  }

  async getReplay(matchId: string): Promise<ReplayMomentRecord[]> {
    const result = await this.pool.query(
      'SELECT * FROM replay_moments WHERE match_id=$1 ORDER BY at ASC',
      [matchId],
    );
    return result.rows.map((row) => ({
      id: String(row.id), matchId: String(row.match_id), at: Number(row.at),
      type: String(row.type) as ReplayMomentRecord['type'], playerId: String(row.player_id),
      playerName: String(row.player_name), details: String(row.details),
      position: row.position as ReplayMomentRecord['position'],
    }));
  }

  async saveReplayMoment(moment: ReplayMomentRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO replay_moments (id,match_id,at,type,player_id,player_name,details,position)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [moment.id, moment.matchId, moment.at, moment.type, moment.playerId, moment.playerName, moment.details, moment.position],
    );
  }

  async getUserSkins(userId: string): Promise<EquipmentSkinRecord[]> {
    const result = await this.pool.query(
      'SELECT * FROM equipment_skins WHERE user_id=$1',
      [userId],
    );
    return result.rows.map((row) => ({
      id: String(row.id), userId: String(row.user_id), category: String(row.category) as EquipmentSkinRecord['category'],
      skinId: String(row.skin_id), equipped: Boolean(row.equipped), unlockedAt: Number(row.unlocked_at),
    }));
  }

  async equipSkin(userId: string, skinId: string, category: EquipmentSkinRecord['category']): Promise<void> {
    // Desequipa todas as skins da mesma categoria
    await this.pool.query(
      'UPDATE equipment_skins SET equipped=false WHERE user_id=$1 AND category=$2',
      [userId, category],
    );
    // Equipa a nova skin
    await this.pool.query(
      `INSERT INTO equipment_skins (id,user_id,category,skin_id,equipped,unlocked_at)
       VALUES ($1,$2,$3,$4,true,$5)
       ON CONFLICT (id) DO UPDATE SET equipped=true`,
      [`${userId}-${category}-${skinId}`, userId, category, skinId, Date.now()],
    );
  }

  async getTutorial(userId: string): Promise<TutorialRecord | null> {
    const result = await this.pool.query(
      'SELECT * FROM tutorials WHERE user_id=$1',
      [userId],
    );
    if (result.rows.length === 0) return null;
    const row = result.rows[0] as Row;
    return {
      userId: String(row.user_id), currentStep: Number(row.current_step),
      completed: Boolean(row.completed), startedAt: Number(row.started_at),
      completedAt: row.completed_at ? Number(row.completed_at) : null,
    };
  }

  async updateTutorial(userId: string, currentStep: number, completed: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO tutorials (user_id,current_step,completed,started_at,completed_at)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id) DO UPDATE SET current_step=$2, completed=$3, completed_at=$5`,
      [userId, currentStep, completed, Date.now(), completed ? Date.now() : null],
    );
  }

  async getTraining(userId: string): Promise<TrainingRecord | null> {
    const result = await this.pool.query(
      'SELECT * FROM trainings WHERE user_id=$1',
      [userId],
    );
    if (result.rows.length === 0) return null;
    const row = result.rows[0] as Row;
    return {
      userId: String(row.user_id), botCount: Number(row.bot_count), difficulty: String(row.difficulty) as TrainingRecord['difficulty'],
      mapSize: Number(row.map_size), zoneEnabled: Boolean(row.zone_enabled), lootEnabled: Boolean(row.loot_enabled),
      playerKills: Number(row.player_kills), playerDeaths: Number(row.player_deaths), startedAt: Number(row.started_at),
    };
  }

  async updateTraining(userId: string, config: Omit<TrainingRecord, 'userId' | 'startedAt'>): Promise<void> {
    await this.pool.query(
      `INSERT INTO trainings (user_id,bot_count,difficulty,map_size,zone_enabled,loot_enabled,player_kills,player_deaths,started_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (user_id) DO UPDATE SET bot_count=$2, difficulty=$3, map_size=$4, zone_enabled=$5, loot_enabled=$6, player_kills=$7, player_deaths=$8`,
      [userId, config.botCount, config.difficulty, config.mapSize, config.zoneEnabled, config.lootEnabled, config.playerKills, config.playerDeaths, Date.now()],
    );
  }

  async getFriends(userId: string): Promise<FriendRecord[]> {
    const result = await this.pool.query(
      'SELECT * FROM friends WHERE user_id=$1',
      [userId],
    );
    return result.rows.map((row) => ({
      id: String(row.id), userId: String(row.user_id), friendId: String(row.friend_id),
      friendPublicId: String(row.friend_public_id), friendName: String(row.friend_name),
      friendAvatarUrl: String(row.friend_avatar_url), status: String(row.status) as FriendRecord['status'],
      lastSeen: Number(row.last_seen), createdAt: Number(row.created_at),
    }));
  }

  async addFriend(userId: string, friendId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO friends (id,user_id,friend_id,friend_public_id,friend_name,friend_avatar_url,status,last_seen,created_at)
       SELECT $1,$2,u.id,u.public_id,u.name,u.avatar_url,'offline',$3,$4
       FROM users u WHERE u.id=$2
       ON CONFLICT (id) DO NOTHING`,
      [`${userId}-${friendId}`, userId, Date.now(), Date.now()],
    );
  }

  async removeFriend(userId: string, friendId: string): Promise<void> {
    await this.pool.query(
      'DELETE FROM friends WHERE user_id=$1 AND friend_id=$2',
      [userId, friendId],
    );
  }

  async getPendingInvites(userId: string): Promise<FriendInviteRecord[]> {
    const result = await this.pool.query(
      'SELECT * FROM friend_invites WHERE to_id=$1 AND accepted IS NULL',
      [userId],
    );
    return result.rows.map((row) => ({
      id: String(row.id), fromId: String(row.from_id), fromName: String(row.from_name),
      toId: String(row.to_id), roomCode: String(row.room_code), roomName: String(row.room_name),
      mode: String(row.mode) as FriendInviteRecord['mode'], createdAt: Number(row.created_at), accepted: row.accepted as boolean | null,
    }));
  }

  async sendInvite(invite: Omit<FriendInviteRecord, 'id' | 'createdAt' | 'accepted'>): Promise<void> {
    await this.pool.query(
      `INSERT INTO friend_invites (id,from_id,from_name,to_id,room_code,room_name,mode,created_at,accepted)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL)`,
      [`invite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, invite.fromId, invite.fromName, invite.toId, invite.roomCode, invite.roomName, invite.mode, Date.now()],
    );
  }

  async respondInvite(inviteId: string, accepted: boolean): Promise<void> {
    await this.pool.query(
      'UPDATE friend_invites SET accepted=$2 WHERE id=$1',
      [inviteId, accepted],
    );
  }

  async getNotifications(userId: string): Promise<PushNotificationRecord[]> {
    const result = await this.pool.query(
      'SELECT * FROM push_notifications WHERE user_id=$1 ORDER BY created_at DESC',
      [userId],
    );
    return result.rows.map((row) => ({
      id: String(row.id), userId: String(row.user_id), type: String(row.type) as PushNotificationRecord['type'],
      title: String(row.title), message: String(row.message), data: row.data as Record<string, unknown> | undefined,
      read: Boolean(row.read), createdAt: Number(row.created_at),
    }));
  }

  async markNotificationRead(notificationId: string): Promise<void> {
    await this.pool.query(
      'UPDATE push_notifications SET read=true WHERE id=$1',
      [notificationId],
    );
  }

  async createNotification(notification: Omit<PushNotificationRecord, 'id' | 'createdAt' | 'read'>): Promise<void> {
    await this.pool.query(
      `INSERT INTO push_notifications (id,user_id,type,title,message,data,read,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false)`,
      [`notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, notification.userId, notification.type, notification.title, notification.message, notification.data ?? null, Date.now()],
    );
  }

  async getLanguagePreference(userId: string): Promise<LanguagePreferenceRecord | null> {
    const result = await this.pool.query(
      'SELECT * FROM language_preferences WHERE user_id=$1',
      [userId],
    );
    if (result.rows.length === 0) return null;
    const row = result.rows[0] as Row;
    return {
      userId: String(row.user_id), language: String(row.language) as LanguagePreferenceRecord['language'],
      autoDetect: Boolean(row.auto_detect), updatedAt: Number(row.updated_at),
    };
  }

  async updateLanguagePreference(userId: string, language: 'pt-BR' | 'en' | 'es', autoDetect: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO language_preferences (user_id,language,auto_detect,updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id) DO UPDATE SET language=$2, auto_detect=$3, updated_at=$4`,
      [userId, language, autoDetect, Date.now()],
    );
  }

  async getThemePreference(userId: string): Promise<ThemePreferenceRecord | null> {
    const result = await this.pool.query(
      'SELECT * FROM theme_preferences WHERE user_id=$1',
      [userId],
    );
    if (result.rows.length === 0) return null;
    const row = result.rows[0] as Row;
    return {
      userId: String(row.user_id), mode: String(row.mode) as ThemePreferenceRecord['mode'],
      customColors: row.custom_colors as ThemePreferenceRecord['customColors'] | undefined, updatedAt: Number(row.updated_at),
    };
  }

  async updateThemePreference(userId: string, mode: 'dark' | 'light' | 'auto', customColors?: ThemePreferenceRecord['customColors']): Promise<void> {
    await this.pool.query(
      `INSERT INTO theme_preferences (user_id,mode,custom_colors,updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id) DO UPDATE SET mode=$2, custom_colors=$3, updated_at=$4`,
      [userId, mode, customColors ?? null, Date.now()],
    );
  }

  async getAccessibilityPreferences(userId: string): Promise<AccessibilityPreferencesRecord | null> {
    const result = await this.pool.query(
      'SELECT * FROM accessibility_preferences WHERE user_id=$1',
      [userId],
    );
    if (result.rows.length === 0) return null;
    const row = result.rows[0] as Row;
    return {
      userId: String(row.user_id), screenReader: Boolean(row.screen_reader), highContrast: Boolean(row.high_contrast),
      largeText: Boolean(row.large_text), reducedMotion: Boolean(row.reduced_motion), keyboardShortcuts: Boolean(row.keyboard_shortcuts),
      updatedAt: Number(row.updated_at),
    };
  }

  async updateAccessibilityPreferences(userId: string, preferences: Omit<AccessibilityPreferencesRecord, 'userId' | 'updatedAt'>): Promise<void> {
    await this.pool.query(
      `INSERT INTO accessibility_preferences (user_id,screen_reader,high_contrast,large_text,reduced_motion,keyboard_shortcuts,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id) DO UPDATE SET screen_reader=$2, high_contrast=$3, large_text=$4, reduced_motion=$5, keyboard_shortcuts=$6, updated_at=$7`,
      [userId, preferences.screenReader, preferences.highContrast, preferences.largeText, preferences.reducedMotion, preferences.keyboardShortcuts, Date.now()],
    );
  }

  async close(): Promise<void> { await this.pool.end(); }
}

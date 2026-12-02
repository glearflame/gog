CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  public_id varchar(16) UNIQUE NOT NULL,
  email varchar(255) UNIQUE NOT NULL,
  password_hash varchar(255),
  name varchar(24) NOT NULL,
  avatar_url text NOT NULL DEFAULT '',
  skin varchar(20) NOT NULL DEFAULT 'scout',
  role varchar(10) NOT NULL DEFAULT 'player',
  matches integer NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  kills integer NOT NULL DEFAULT 0,
  damage integer NOT NULL DEFAULT 0,
  rp integer NOT NULL DEFAULT 0,
  xp integer NOT NULL DEFAULT 0,
  level integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_leaderboard_idx ON users(rp DESC, wins DESC, kills DESC);
CREATE INDEX IF NOT EXISTS users_xp_idx ON users(xp DESC, level DESC);
CREATE INDEX IF NOT EXISTS users_email_idx ON users(email);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY,
  token_hash text UNIQUE NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS matches (
  id uuid PRIMARY KEY,
  room_code varchar(12) NOT NULL,
  mode varchar(10) NOT NULL,
  ranked boolean NOT NULL,
  season varchar(10) NOT NULL DEFAULT 'S1',
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS matches_ended_idx ON matches(ended_at DESC);
CREATE INDEX IF NOT EXISTS matches_mode_ranked_idx ON matches(mode, ranked, ended_at DESC);
CREATE INDEX IF NOT EXISTS matches_season_idx ON matches(season, ended_at DESC);

CREATE TABLE IF NOT EXISTS match_players (
  match_id uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name varchar(24) NOT NULL,
  team integer NOT NULL,
  kills integer NOT NULL,
  damage integer NOT NULL,
  placement integer NOT NULL,
  won boolean NOT NULL,
  rp_delta integer NOT NULL,
  season varchar(10) NOT NULL DEFAULT 'S1',
  PRIMARY KEY (match_id, user_id)
);
CREATE INDEX IF NOT EXISTS match_players_user_idx ON match_players(user_id, match_id);
CREATE INDEX IF NOT EXISTS match_players_placement_idx ON match_players(user_id, placement, kills DESC);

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
CREATE INDEX IF NOT EXISTS challenges_user_idx ON challenges(user_id, period, completed);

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
CREATE INDEX IF NOT EXISTS seasonal_events_active_idx ON seasonal_events(active, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS replay_moments (
  id varchar(255) PRIMARY KEY,
  match_id uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  at bigint NOT NULL,
  type varchar(20) NOT NULL,
  player_id uuid NOT NULL,
  player_name varchar(24) NOT NULL,
  details text NOT NULL,
  position jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS replay_moments_match_idx ON replay_moments(match_id, at ASC);

CREATE TABLE IF NOT EXISTS equipment_skins (
  id varchar(255) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category varchar(20) NOT NULL,
  skin_id varchar(100) NOT NULL,
  equipped boolean NOT NULL DEFAULT false,
  unlocked_at bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS equipment_skins_user_idx ON equipment_skins(user_id, category);

CREATE TABLE IF NOT EXISTS tutorials (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  current_step integer NOT NULL DEFAULT 1,
  completed boolean NOT NULL DEFAULT false,
  started_at bigint NOT NULL,
  completed_at bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trainings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bot_count integer NOT NULL DEFAULT 3,
  difficulty varchar(10) NOT NULL DEFAULT 'medium',
  map_size integer NOT NULL DEFAULT 160,
  zone_enabled boolean NOT NULL DEFAULT true,
  loot_enabled boolean NOT NULL DEFAULT true,
  player_kills integer NOT NULL DEFAULT 0,
  player_deaths integer NOT NULL DEFAULT 0,
  started_at bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS friends (
  id varchar(255) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id uuid NOT NULL,
  friend_public_id varchar(16) NOT NULL,
  friend_name varchar(24) NOT NULL,
  friend_avatar_url text NOT NULL DEFAULT '',
  status varchar(10) NOT NULL DEFAULT 'offline',
  last_seen bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS friends_user_idx ON friends(user_id);

CREATE TABLE IF NOT EXISTS friend_invites (
  id varchar(255) PRIMARY KEY,
  from_id uuid NOT NULL,
  from_name varchar(24) NOT NULL,
  to_id uuid NOT NULL,
  room_code varchar(12) NOT NULL,
  room_name varchar(100) NOT NULL,
  mode varchar(20) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted boolean
);
CREATE INDEX IF NOT EXISTS friend_invites_to_idx ON friend_invites(to_id, accepted);

CREATE TABLE IF NOT EXISTS push_notifications (
  id varchar(255) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type varchar(30) NOT NULL,
  title varchar(100) NOT NULL,
  message text NOT NULL,
  data jsonb,
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_notifications_user_idx ON push_notifications(user_id, read);

CREATE TABLE IF NOT EXISTS language_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  language varchar(10) NOT NULL DEFAULT 'pt-BR',
  auto_detect boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS theme_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mode varchar(10) NOT NULL DEFAULT 'dark',
  custom_colors jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS accessibility_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  screen_reader boolean NOT NULL DEFAULT false,
  high_contrast boolean NOT NULL DEFAULT false,
  large_text boolean NOT NULL DEFAULT false,
  reduced_motion boolean NOT NULL DEFAULT false,
  keyboard_shortcuts boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- O servidor acessa o Postgres diretamente. As APIs anon/authenticated do
-- Supabase não recebem políticas: os dados não ficam expostos pelo PostgREST.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE battle_pass ENABLE ROW LEVEL SECURITY;
ALTER TABLE seasonal_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE replay_moments ENABLE ROW LEVEL SECURITY;
ALTER TABLE equipment_skins ENABLE ROW LEVEL SECURITY;
ALTER TABLE tutorials ENABLE ROW LEVEL SECURITY;
ALTER TABLE trainings ENABLE ROW LEVEL SECURITY;
ALTER TABLE friends ENABLE ROW LEVEL SECURITY;
ALTER TABLE friend_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE language_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE theme_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE accessibility_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_players ENABLE ROW LEVEL SECURITY;

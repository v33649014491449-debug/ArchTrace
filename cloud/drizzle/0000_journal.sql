CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  organization TEXT NOT NULL DEFAULT '',
  role_requested TEXT NOT NULL DEFAULT '设计单位',
  wallet_address TEXT COLLATE NOCASE UNIQUE,
  wallet_verified_at TEXT,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS wallet_challenges (
  session_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
  address TEXT NOT NULL,
  origin TEXT NOT NULL,
  message TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS auth_attempts (
  source_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS auth_attempts_window ON auth_attempts(window_start);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS workgroup_files (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size BETWEEN 0 AND 26214400),
  mime TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ready INTEGER NOT NULL DEFAULT 0,
  shared INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workgroup_files_owner ON workgroup_files(owner_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workgroup_files_pending ON workgroup_files(created_at) WHERE ready = 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS workgroup_messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  reply_to TEXT,
  attachments TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(owner_id, client_id)
);

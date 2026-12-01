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

-- Existing email and Steam links remain valid. Gmail PIN is a restricted
-- email flow. Google identities use their own stable subject namespace.
ALTER TABLE auth_requests ADD COLUMN gmail_only INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE google_auth_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  client_id TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE google_links (
  id TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider = 'google'),
  subject TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  linked INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE google_proofs (
  proof TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL DEFAULT 'google' CHECK (provider = 'google'),
  purpose TEXT NOT NULL CHECK (purpose IN ('login','reset','link','finish')),
  subject TEXT,
  label TEXT,
  session TEXT REFERENCES sessions(token_hash) ON DELETE CASCADE,
  link_id TEXT REFERENCES google_links(id) ON DELETE CASCADE,
  remember INTEGER NOT NULL DEFAULT 0,
  issued INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  CHECK ((subject IS NULL AND label IS NULL AND link_id IS NULL) OR
    (subject IS NOT NULL AND label IS NOT NULL AND purpose <> 'login'))
);
--> statement-breakpoint
CREATE INDEX google_proofs_expiry ON google_proofs(expires);
--> statement-breakpoint
CREATE INDEX google_proofs_session ON google_proofs(session);
--> statement-breakpoint
CREATE INDEX google_proofs_link ON google_proofs(link_id);

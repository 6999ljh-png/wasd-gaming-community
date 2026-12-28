ALTER TABLE sessions ADD COLUMN device TEXT;
--> statement-breakpoint
ALTER TABLE sessions ADD COLUMN started INTEGER;
--> statement-breakpoint
ALTER TABLE sessions ADD COLUMN public_id TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX session_public_id ON sessions(public_id);
--> statement-breakpoint
ALTER TABLE players ADD COLUMN credentials_changed INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE account_links (
  id TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('email','steam')),
  subject TEXT NOT NULL,
  label TEXT NOT NULL,
  linked INTEGER NOT NULL,
  UNIQUE (provider,subject),
  UNIQUE (player,provider)
);
--> statement-breakpoint
CREATE TABLE auth_requests (
  proof TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('email','steam')),
  purpose TEXT NOT NULL CHECK (purpose IN ('login','link','reset')),
  session TEXT REFERENCES sessions(token_hash) ON DELETE CASCADE,
  remember INTEGER NOT NULL,
  started INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX auth_requests_expiry ON auth_requests(expires);
--> statement-breakpoint
CREATE INDEX auth_requests_session ON auth_requests(session);
--> statement-breakpoint
CREATE TABLE auth_tickets (
  proof TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('email','steam')),
  purpose TEXT NOT NULL CHECK (purpose IN ('finish','link','reset')),
  subject TEXT NOT NULL,
  label TEXT NOT NULL,
  session TEXT REFERENCES sessions(token_hash) ON DELETE CASCADE,
  link_id TEXT REFERENCES account_links(id) ON DELETE CASCADE,
  remember INTEGER NOT NULL,
  issued INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX auth_tickets_expiry ON auth_tickets(expires);
--> statement-breakpoint
CREATE INDEX auth_tickets_session ON auth_tickets(session);
--> statement-breakpoint
CREATE INDEX auth_tickets_link ON auth_tickets(link_id);

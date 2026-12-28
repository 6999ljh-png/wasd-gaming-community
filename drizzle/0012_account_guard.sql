-- Secrets for authenticators are sealed using a Worker secret shared by the two slots.
CREATE TABLE factors (
  player TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  version TEXT NOT NULL UNIQUE,
  sealed TEXT NOT NULL,
  last_step INTEGER NOT NULL,
  enabled INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE recovery_codes (
  version TEXT NOT NULL REFERENCES factors(version) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  PRIMARY KEY(version,digest)
);
--> statement-breakpoint
CREATE TABLE factor_setups (
  session TEXT PRIMARY KEY NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  version TEXT NOT NULL UNIQUE,
  sealed TEXT NOT NULL,
  digests TEXT NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE factor_approvals (
  proof TEXT PRIMARY KEY NOT NULL,
  session TEXT NOT NULL UNIQUE REFERENCES sessions(token_hash) ON DELETE CASCADE,
  identity TEXT NOT NULL REFERENCES google_links(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK(action IN ('factor-add','factor-remove','factor-codes')),
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE second_requests (
  proof TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL REFERENCES factors(version) ON DELETE CASCADE,
  remember INTEGER NOT NULL,
  source TEXT NOT NULL,
  identity TEXT,
  epoch INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX second_expiry ON second_requests(expires);
--> statement-breakpoint
CREATE INDEX second_owner ON second_requests(version);
--> statement-breakpoint
CREATE TABLE known_browsers (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  seen INTEGER NOT NULL,
  PRIMARY KEY(player,digest)
);
--> statement-breakpoint
CREATE INDEX known_expiry ON known_browsers(seen);
--> statement-breakpoint
CREATE TABLE security_events (
  id TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  device TEXT NOT NULL,
  created INTEGER NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX security_inbox ON security_events(player,acknowledged,created);
--> statement-breakpoint
CREATE INDEX security_expiry ON security_events(created);
--> statement-breakpoint
CREATE TABLE appeal_access (
  proof TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  until_time INTEGER NOT NULL,
  epoch INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX appeal_expiry ON appeal_access(expires);
--> statement-breakpoint
CREATE TABLE restriction_appeals (
  id TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('ban','mute')),
  until_time INTEGER NOT NULL,
  detail TEXT NOT NULL,
  created INTEGER NOT NULL,
  decision TEXT CHECK(decision IN ('lift','keep')),
  reply TEXT,
  reviewed INTEGER,
  UNIQUE(player,kind,until_time)
);
--> statement-breakpoint
CREATE INDEX appeal_queue ON restriction_appeals(reviewed,until_time);
--> statement-breakpoint
-- Opaque, account-specific marker for forgetting a revoked browser.
ALTER TABLE sessions ADD COLUMN browser_digest TEXT;

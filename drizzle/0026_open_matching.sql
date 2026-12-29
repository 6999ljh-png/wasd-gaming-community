-- One ticket can cover several games, but can be in only one room.
ALTER TABLE seats ADD COLUMN extra_games TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN sample TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX seats_sample ON seats(sample) WHERE sample IS NOT NULL;
--> statement-breakpoint
-- A suspended ticket is never eligible for an automatic claim, listing,
-- or public presence count. Revoking its source session cancels it.
ALTER TABLE seats ADD COLUMN watch_session TEXT REFERENCES sessions(token_hash) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN watch_from INTEGER;
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN watch_until INTEGER;
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN alert_at INTEGER;
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN alert_game TEXT;
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN alert_source TEXT;
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN push_box TEXT;
--> statement-breakpoint
CREATE INDEX watch_expiry ON seats(watch_until) WHERE watch_until IS NOT NULL;
--> statement-breakpoint
CREATE INDEX alert_throttle ON seats(alert_source,alert_at) WHERE alert_source IS NOT NULL;
--> statement-breakpoint
CREATE TABLE duo_push_key (
  id INTEGER PRIMARY KEY CHECK(id=1),
  public_key TEXT NOT NULL,
  sealed TEXT NOT NULL
);
--> statement-breakpoint
-- Short-lived analytics use a random sample key distinct from any ticket,
-- account, client session or room ID. No chat or player data is copied.
CREATE TABLE duo_samples (
  sample TEXT PRIMARY KEY NOT NULL,
  game TEXT NOT NULL,
  multi INTEGER NOT NULL,
  started INTEGER NOT NULL,
  matched INTEGER,
  waited INTEGER,
  confirmed INTEGER,
  watched INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX duo_sample_time ON duo_samples(started);
--> statement-breakpoint
CREATE TABLE duo_nights (
  player TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  game TEXT NOT NULL,
  starts INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX duo_night_games ON duo_nights(starts,game);

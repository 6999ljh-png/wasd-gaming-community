-- Announcements live with their post. A reservation never authenticates a
-- player, joins a queue or exposes an in-game tag. Room access is separate.
CREATE TABLE rallies (
  post TEXT PRIMARY KEY NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  offer TEXT NOT NULL UNIQUE,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  region TEXT NOT NULL,
  rules TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK(capacity BETWEEN 2 AND 5),
  require_mic INTEGER NOT NULL,
  approval INTEGER NOT NULL,
  starts INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  launched INTEGER NOT NULL DEFAULT 0,
  closed INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX rally_expiry ON rallies(closed,expires);
--> statement-breakpoint
CREATE TABLE rally_seats (
  post TEXT NOT NULL REFERENCES rallies(post) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  request TEXT NOT NULL UNIQUE,
  approved INTEGER NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY(post,player)
);
--> statement-breakpoint
CREATE INDEX rally_player ON rally_seats(player);
--> statement-breakpoint
ALTER TABLE squads ADD COLUMN rally_post TEXT REFERENCES rallies(post) ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX squad_rally ON squads(rally_post) WHERE rally_post IS NOT NULL;
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN auto_title INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN mentioned TEXT REFERENCES players(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE TABLE post_drafts (
  id TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  payload TEXT NOT NULL,
  revision INTEGER NOT NULL,
  saved INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX drafts_owner ON post_drafts(player,saved);
--> statement-breakpoint
CREATE INDEX drafts_expiry ON post_drafts(expires);
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN studio_key TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX posts_studio_key ON posts(author,studio_key) WHERE studio_key IS NOT NULL;
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN studio_digest TEXT;

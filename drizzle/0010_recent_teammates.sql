-- Existing seats and older clients have not made a choice for this room.
ALTER TABLE seats ADD COLUMN keep_recent INTEGER NOT NULL DEFAULT 0 CHECK(keep_recent IN (0,1));
--> statement-breakpoint
ALTER TABLE players ADD COLUMN remember_teammates INTEGER NOT NULL DEFAULT 1 CHECK(remember_teammates IN (0,1));
--> statement-breakpoint
-- Each owner can remove an entry independently. No room ticket, name,
-- game tag, chat, skill, voice preference or presence is copied here.
CREATE TABLE recent_teammates (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  peer TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  game TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('casual','competitive')),
  region TEXT NOT NULL,
  paired_at INTEGER NOT NULL,
  PRIMARY KEY(player,peer),
  CHECK(player<>peer)
);
--> statement-breakpoint
CREATE INDEX recent_by_player ON recent_teammates(player,paired_at DESC,peer);
--> statement-breakpoint
CREATE INDEX recent_by_peer ON recent_teammates(peer,paired_at DESC);
--> statement-breakpoint
CREATE INDEX recent_expiry ON recent_teammates(paired_at);

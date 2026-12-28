-- A positive tag belongs to one consented encounter and leaves with it.
ALTER TABLE recent_teammates ADD COLUMN commendation TEXT CHECK(commendation IN ('team','kind','calm','guide'));
--> statement-breakpoint
CREATE TABLE match_pauses (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  peer TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  PRIMARY KEY(player,peer),
  CHECK(player<>peer)
);
--> statement-breakpoint
CREATE INDEX match_pause_expiry ON match_pauses(expires);
--> statement-breakpoint
CREATE INDEX match_pause_peer ON match_pauses(peer,player);
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN style TEXT NOT NULL DEFAULT 'any' CHECK(style IN ('any','relaxed','focus','learn','guide'));
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN language TEXT NOT NULL DEFAULT 'any' CHECK(language IN ('any','zh','en','ja','ko'));

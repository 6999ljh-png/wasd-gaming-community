-- Old tickets remain unrestricted. Legacy squads have capacity 3..5.
ALTER TABLE seats ADD COLUMN rules TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE duo_invites ADD COLUMN rules TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE squads ADD COLUMN rules TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
ALTER TABLE squads ADD COLUMN duo INTEGER NOT NULL DEFAULT 0 CHECK(duo=0 OR (duo=1 AND capacity=3));
--> statement-breakpoint
CREATE TABLE game_wishes (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  game_key TEXT NOT NULL,
  title TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY(player,game_key)
);
--> statement-breakpoint
CREATE INDEX game_wish_votes ON game_wishes(game_key,created);

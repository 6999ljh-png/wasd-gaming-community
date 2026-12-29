-- A player's optional competitive rank is private. A seat keeps its own
-- snapshot so editing the profile never changes an active search.
CREATE TABLE duo_ranks (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  game TEXT NOT NULL,
  rank TEXT NOT NULL,
  PRIMARY KEY(player, game)
);
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN tier INTEGER NOT NULL DEFAULT 0 CHECK(tier BETWEEN 0 AND 64);
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN same_rank INTEGER NOT NULL DEFAULT 0 CHECK(same_rank IN (0,1));

-- One row per player, no unbounded log of visits or tasks.
CREATE TABLE player_progress (
  player TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  last_day INTEGER NOT NULL DEFAULT -1,
  checkins INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  best INTEGER NOT NULL DEFAULT 0,
  week_bits INTEGER NOT NULL DEFAULT 0,
  reward_day INTEGER NOT NULL DEFAULT -1,
  reward_bits INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  bonus INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
ALTER TABLE participants ADD COLUMN joined INTEGER;
--> statement-breakpoint
CREATE INDEX participant_day ON participants(player,joined);
--> statement-breakpoint
CREATE INDEX player_daily_posts ON posts(author,created);
--> statement-breakpoint
CREATE INDEX player_daily_replies ON comments(author,created);
--> statement-breakpoint
CREATE INDEX player_daily_bookmarks ON bookmarks(player,created);

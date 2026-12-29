-- Shared publisher metadata only. Never cache a personalized response.
CREATE TABLE news_cache (
  game TEXT PRIMARY KEY NOT NULL,
  items TEXT NOT NULL DEFAULT '[]',
  refreshed INTEGER NOT NULL DEFAULT 0,
  retry INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
-- Anonymous interaction totals. No player, post, raw search or IP column.
CREATE TABLE community_counts (
  hour INTEGER NOT NULL,
  source TEXT NOT NULL,
  game TEXT NOT NULL,
  action TEXT NOT NULL,
  amount INTEGER NOT NULL,
  PRIMARY KEY(hour,source,game,action)
);
--> statement-breakpoint
-- Use the existing anonymous, short-lived queue sample to measure real
-- community joins, matches and readiness independently of button clicks.
ALTER TABLE duo_samples ADD COLUMN community INTEGER NOT NULL DEFAULT 0;

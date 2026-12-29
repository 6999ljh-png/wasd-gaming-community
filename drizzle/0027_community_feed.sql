-- One private settings row per member. The generation rejects delayed
-- signals from before a reset or opt-out, even in another tab.
CREATE TABLE feed_settings (
  player TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  choices TEXT NOT NULL DEFAULT '{}',
  revision INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
-- Daily presence of each signal, never search text, raw clicks or messages.
CREATE TABLE feed_signals (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  game TEXT NOT NULL,
  kind TEXT NOT NULL,
  day INTEGER NOT NULL,
  observed INTEGER NOT NULL,
  PRIMARY KEY(player,day,game,kind)
);
--> statement-breakpoint
CREATE INDEX feed_expiration ON feed_signals(day);
--> statement-breakpoint
CREATE TABLE feed_hidden (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY(player,post)
);
--> statement-breakpoint
CREATE INDEX feed_hidden_post ON feed_hidden(post);

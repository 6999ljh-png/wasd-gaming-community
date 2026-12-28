-- Aggregated failures only. No individual request data or account references.
CREATE TABLE service_incidents (
  minute INTEGER NOT NULL,
  area TEXT NOT NULL,
  amount INTEGER NOT NULL,
  latest INTEGER NOT NULL,
  PRIMARY KEY(minute,area)
);
--> statement-breakpoint
CREATE INDEX players_signup_time ON players(created);
--> statement-breakpoint
CREATE INDEX players_activity ON players(seen);
--> statement-breakpoint
CREATE INDEX comment_time ON comments(created);
--> statement-breakpoint
CREATE INDEX posts_page ON posts(created DESC,id DESC);
--> statement-breakpoint
CREATE INDEX posts_category_page ON posts(category,created DESC,id DESC);
--> statement-breakpoint
CREATE INDEX posts_game_page ON posts(game,created DESC,id DESC);
--> statement-breakpoint
-- Compare the secret bindings at promotion without storing either key.
CREATE TABLE guard_binding (
  id INTEGER PRIMARY KEY CHECK(id=1),
  fingerprint TEXT NOT NULL
);

-- Following never creates a friendship or unlocks messages or presence.
ALTER TABLE players ADD COLUMN allow_follows INTEGER NOT NULL DEFAULT 1 CHECK(allow_follows IN (0,1));
--> statement-breakpoint
CREATE TABLE follows (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  author TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY(player,author),
  CHECK(player<>author)
);
--> statement-breakpoint
CREATE INDEX followed_by ON follows(author,created DESC,player);
--> statement-breakpoint
CREATE INDEX following ON follows(player,created DESC,author);
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN edited INTEGER;
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN reply_to TEXT;
--> statement-breakpoint
CREATE INDEX comment_parent ON comments(reply_to);
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN mentioned TEXT REFERENCES players(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX comment_mention ON comments(mentioned);
--> statement-breakpoint
CREATE TABLE comment_likes (
  comment TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY(comment,player)
);
--> statement-breakpoint
CREATE INDEX likes_by_player ON comment_likes(player,created);
--> statement-breakpoint
ALTER TABLE notices ADD COLUMN comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE;
--> statement-breakpoint
CREATE INDEX notices_for_comment ON notices(comment_id,actor,kind);

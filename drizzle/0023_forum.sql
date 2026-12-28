-- A ballot is scoped to one post and one account. The options on the post
-- stay immutable even if its author updates the accompanying text.
ALTER TABLE posts ADD COLUMN poll TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN poll_until INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE poll_votes (
  post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  choices TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY(post,player)
);
--> statement-breakpoint
CREATE INDEX polls_by_player ON poll_votes(player);
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN pinned_until INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN profile_pin INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE UNIQUE INDEX profile_pin_once ON posts(author) WHERE profile_pin=1;
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN featured INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX featured_posts ON posts(featured,created) WHERE featured=1;
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE UNIQUE INDEX top_reply ON comments(post) WHERE pinned=1;
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN edited INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS reply_thread ON comments(reply_to,post);
--> statement-breakpoint
ALTER TABLE comments ADD COLUMN image TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE INDEX comment_media ON comments(image) WHERE image<>'';

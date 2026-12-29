-- Viewing is private to this account. Posts themselves keep their lifetime.
CREATE TABLE story_reads (
  viewer TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  PRIMARY KEY(viewer,post)
);
--> statement-breakpoint
CREATE INDEX story_expiry ON story_reads(expires);
--> statement-breakpoint
CREATE INDEX story_post_reads ON story_reads(post);
--> statement-breakpoint
-- Removing the original post only removes the private reply's reference.
ALTER TABLE messages ADD COLUMN story_post TEXT REFERENCES posts(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX story_post_replies ON messages(story_post) WHERE story_post IS NOT NULL;

--> statement-breakpoint
CREATE INDEX stories_comment_pair ON comments(post,author);

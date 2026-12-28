-- Existing images remain compatible. Only video uploads count against
-- the separate short-clip budget. Comment images can outlive their post
-- if a second attachment or an unexpired private draft still uses them.
ALTER TABLE uploads ADD COLUMN clip_bytes INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX clip_budget ON uploads(player,clip_bytes) WHERE clip_bytes>0;
--> statement-breakpoint
ALTER TABLE uploads ADD COLUMN in_comments INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX comment_uploads ON uploads(path) WHERE in_comments=1;
--> statement-breakpoint
CREATE INDEX post_media_video ON posts(video) WHERE video<>'';

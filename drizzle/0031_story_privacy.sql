-- Only preferences are durable. The short-lived story store is deliberately
-- separate from the public posts, search, recommendations and profile counts.
CREATE TABLE story_options (
  player TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  alerts TEXT NOT NULL DEFAULT 'all' CHECK(alerts IN ('all','stars','off')),
  revision INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE story_contacts (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  peer TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK(mode IN ('normal','star','quiet','hidden')),
  limited INTEGER NOT NULL CHECK(limited IN (0,1)),
  PRIMARY KEY(player,peer), CHECK(player<>peer)
);
--> statement-breakpoint
CREATE INDEX story_contacts_inbound ON story_contacts(peer);
--> statement-breakpoint
CREATE TABLE private_stories (
  id TEXT PRIMARY KEY,
  author TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  studio_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  scope TEXT NOT NULL CHECK(scope IN ('friends','selected','self')),
  game TEXT NOT NULL,
  content TEXT NOT NULL,
  images TEXT NOT NULL,
  video TEXT NOT NULL,
  tags TEXT NOT NULL,
  created INTEGER NOT NULL,
  withdrawn INTEGER NOT NULL DEFAULT 0,
  UNIQUE(author,studio_key)
);
--> statement-breakpoint
CREATE INDEX private_story_time ON private_stories(created);
--> statement-breakpoint
CREATE INDEX private_story_author ON private_stories(author,created DESC);
--> statement-breakpoint
-- Membership is captured on publish. A reader cannot obtain old content
-- by joining later, unblocking someone or restoring a friendship.
CREATE TABLE story_grants (
  story TEXT NOT NULL REFERENCES private_stories(id) ON DELETE CASCADE,
  viewer TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  seen INTEGER NOT NULL DEFAULT 0,
  liked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(story,viewer)
);
--> statement-breakpoint
CREATE INDEX story_grants_viewer ON story_grants(viewer,story);
--> statement-breakpoint
-- References disappear with the private story. Actual private messages stay.
CREATE TABLE story_reply_links (
  sender TEXT NOT NULL,
  message TEXT NOT NULL,
  story TEXT NOT NULL REFERENCES private_stories(id) ON DELETE CASCADE,
  PRIMARY KEY(sender,message),
  FOREIGN KEY(sender,message) REFERENCES messages(sender,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX story_reply_origin ON story_reply_links(story);
--> statement-breakpoint
-- A private upload must NEVER turn public when a story expires or a backup
-- is restored without the ephemeral story. Keep the marker until KV cleanup.
ALTER TABLE uploads ADD COLUMN private_story TEXT;
--> statement-breakpoint
CREATE INDEX story_private_uploads ON uploads(private_story) WHERE private_story IS NOT NULL;

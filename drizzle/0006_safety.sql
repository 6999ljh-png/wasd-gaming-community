-- Existing friendships are preserved. New friendships require a pending invitation.
ALTER TABLE players ADD COLUMN show_presence INTEGER NOT NULL DEFAULT 1 CHECK (show_presence IN (0,1));
--> statement-breakpoint
ALTER TABLE players ADD COLUMN allow_requests INTEGER NOT NULL DEFAULT 1 CHECK (allow_requests IN (0,1));
--> statement-breakpoint
CREATE TABLE friend_requests (
  id TEXT PRIMARY KEY NOT NULL,
  sender TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  declined INTEGER NOT NULL DEFAULT 0,
  UNIQUE (sender,recipient),
  CHECK (sender<>recipient)
);
--> statement-breakpoint
CREATE INDEX friend_requests_inbox ON friend_requests(recipient,expires);
--> statement-breakpoint
CREATE INDEX friend_requests_expiry ON friend_requests(expires);
--> statement-breakpoint
CREATE TABLE blocks (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  peer TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY(player,peer),
  CHECK(player<>peer)
);
--> statement-breakpoint
CREATE INDEX blocks_peer ON blocks(peer,player);
--> statement-breakpoint
-- Owner subjects are provisioned out-of-band. No user-facing API writes this table.
CREATE TABLE moderation_owners (
  subject TEXT PRIMARY KEY NOT NULL CHECK(length(subject)=64)
);
--> statement-breakpoint
CREATE TABLE moderation_sessions (
  session TEXT PRIMARY KEY NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  identity TEXT NOT NULL REFERENCES account_links(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE reports (
  id TEXT PRIMARY KEY NOT NULL,
  reporter TEXT REFERENCES players(id) ON DELETE SET NULL,
  subject TEXT REFERENCES players(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK(kind IN ('player','post','comment','dm','room','event')),
  target TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT NOT NULL,
  evidence TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  context TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL,
  decision TEXT,
  reviewed INTEGER
);
--> statement-breakpoint
CREATE UNIQUE INDEX pending_report ON reports(reporter,subject,kind,target) WHERE reviewed IS NULL;
--> statement-breakpoint
CREATE INDEX reports_queue ON reports(reviewed,created);
--> statement-breakpoint
CREATE INDEX reports_sent ON reports(reporter,created);
--> statement-breakpoint
CREATE INDEX reports_subject ON reports(subject);
--> statement-breakpoint
CREATE TABLE moderation_actions (
  id TEXT PRIMARY KEY NOT NULL,
  moderator TEXT NOT NULL,
  subject TEXT,
  report TEXT,
  action TEXT NOT NULL,
  reason TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER
);
--> statement-breakpoint
CREATE INDEX moderation_history ON moderation_actions(created);
--> statement-breakpoint
CREATE TABLE restrictions (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('mute','ban')),
  expires INTEGER NOT NULL,
  PRIMARY KEY(player,kind)
);
--> statement-breakpoint
CREATE INDEX restrictions_expiry ON restrictions(expires);
--> statement-breakpoint
-- Images are private until referenced by a public post or profile.
CREATE TABLE draft_images (
  path TEXT PRIMARY KEY NOT NULL REFERENCES uploads(path) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX draft_expiry ON draft_images(expires);
--> statement-breakpoint
CREATE INDEX avatars_in_use ON players(avatar);

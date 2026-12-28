-- Temporarily retain only the public text that needs review. An approval
-- allows one exact re-submission by the author in the original context.
CREATE TABLE content_checks (
  id TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  digest TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK(kind IN ('player','comment','post','event')),
  reason TEXT NOT NULL,
  evidence TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  reviewed INTEGER,
  decision TEXT CHECK(decision IN ('allow','reject','used'))
);
--> statement-breakpoint
CREATE INDEX checks_pending ON content_checks(reviewed,created);
--> statement-breakpoint
CREATE INDEX checks_owner ON content_checks(player,created);
--> statement-breakpoint
CREATE INDEX checks_expiry ON content_checks(expires);
--> statement-breakpoint
CREATE INDEX expired_appeals ON restriction_appeals(until_time);
--> statement-breakpoint
CREATE TABLE content_uses (
  approval TEXT PRIMARY KEY NOT NULL REFERENCES content_checks(id) ON DELETE CASCADE
);

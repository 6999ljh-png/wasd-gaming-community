-- This permission is scoped to a login on one device. D1 removes its
-- encrypted push capability and pending work when that session ends.
CREATE TABLE story_push_devices (
  id TEXT PRIMARY KEY,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  session TEXT NOT NULL UNIQUE REFERENCES sessions(token_hash) ON DELETE CASCADE,
  endpoint_hash TEXT NOT NULL UNIQUE,
  sealed TEXT NOT NULL,
  bucket INTEGER NOT NULL CHECK(bucket BETWEEN 0 AND 7),
  locale TEXT NOT NULL,
  zone TEXT NOT NULL,
  quiet_start INTEGER,
  quiet_end INTEGER,
  added INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  next_send INTEGER NOT NULL DEFAULT 0,
  lease INTEGER NOT NULL DEFAULT 0,
  retry INTEGER NOT NULL DEFAULT 0,
  tested INTEGER NOT NULL DEFAULT 0,
  CHECK((quiet_start IS NULL AND quiet_end IS NULL) OR
    (quiet_start IS NOT NULL AND quiet_end IS NOT NULL AND quiet_start BETWEEN 0 AND 1439
    AND quiet_end BETWEEN 0 AND 1439 AND quiet_start<>quiet_end))
);
--> statement-breakpoint
CREATE INDEX story_push_player ON story_push_devices(player);
--> statement-breakpoint
-- Each row is a reference, never a copy of the text, media or a friend's name.
CREATE TABLE story_push_jobs (
  device TEXT NOT NULL REFERENCES story_push_devices(id) ON DELETE CASCADE,
  story TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  created INTEGER NOT NULL,
  due INTEGER NOT NULL,
  PRIMARY KEY (device,story)
);
--> statement-breakpoint
CREATE INDEX story_push_ready ON story_push_jobs(bucket,due,device);
--> statement-breakpoint
-- A rolling counter for operations, with no device, player or content IDs.
CREATE TABLE story_push_counts (
  hour INTEGER PRIMARY KEY,
  accepted INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  retired INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0
);

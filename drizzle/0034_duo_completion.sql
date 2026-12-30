-- Keep a short-lived, owner-only completion signal on the existing retry
-- record. No opponent, room, settings, game tags or chat are copied here.
ALTER TABLE closed_seats ADD COLUMN completed_for TEXT REFERENCES players(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE closed_seats ADD COLUMN remembered INTEGER NOT NULL DEFAULT 0;

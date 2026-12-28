-- A listing is optional and lasts at most as long as this search. It has
-- an independent random id. Neither a seat ticket nor a player id is public.
ALTER TABLE seats ADD COLUMN listing TEXT;
--> statement-breakpoint
-- A revoked session hides its listing without removing the player's seat
-- from a second device. Old clients and existing searches stay unlisted.
ALTER TABLE seats ADD COLUMN listed_by TEXT REFERENCES sessions(token_hash) ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX board_listing ON seats(listing) WHERE listing IS NOT NULL;
--> statement-breakpoint
CREATE INDEX board_session ON seats(listed_by) WHERE listed_by IS NOT NULL;
--> statement-breakpoint
CREATE INDEX board_waiting ON seats(joined,listing) WHERE room IS NULL AND listing IS NOT NULL AND listed_by IS NOT NULL;

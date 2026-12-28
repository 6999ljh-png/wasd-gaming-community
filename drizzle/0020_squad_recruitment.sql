-- Only an active, public squad holds a link. Removing the post unlinks it
-- without deleting the squad. No room code or roster is added to posts.
ALTER TABLE squads ADD COLUMN recruit_post TEXT REFERENCES posts(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE squads ADD COLUMN recruit_offer TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX squad_recruit_post ON squads(recruit_post) WHERE recruit_post IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX squad_recruit_offer ON squads(recruit_offer) WHERE recruit_offer IS NOT NULL;

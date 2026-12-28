-- Defaults retain compatibility with players who queued before the release.
ALTER TABLE seats ADD COLUMN region TEXT NOT NULL DEFAULT 'any' CHECK(region IN ('any','cn','asia','na','eu','oce'));
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN skill INTEGER NOT NULL DEFAULT 0 CHECK(skill BETWEEN 0 AND 4);
--> statement-breakpoint
ALTER TABLE seats ADD COLUMN same_mic INTEGER NOT NULL DEFAULT 0 CHECK(same_mic IN (0,1));

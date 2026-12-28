CREATE TABLE image_cleanup (
  path TEXT PRIMARY KEY NOT NULL,
  due INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX image_cleanup_due ON image_cleanup(due);

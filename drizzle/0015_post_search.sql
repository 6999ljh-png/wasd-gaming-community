-- This index is derived from public posts and rebuilt after an isolated restore.
CREATE VIRTUAL TABLE post_search USING fts5(post UNINDEXED, body, tokenize='trigram');
--> statement-breakpoint
ALTER TABLE posts ADD COLUMN search_ready INTEGER NOT NULL DEFAULT 0 CHECK(search_ready IN (0,1));
--> statement-breakpoint
CREATE INDEX posts_unindexed ON posts(search_ready) WHERE search_ready=0;
--> statement-breakpoint
CREATE INDEX posts_author_page ON posts(author,created DESC,id DESC);
--> statement-breakpoint
CREATE INDEX bookmarks_page ON bookmarks(player,created DESC,post DESC);

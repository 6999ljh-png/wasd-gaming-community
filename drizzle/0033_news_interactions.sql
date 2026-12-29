-- A topic is created on the first contribution. Keep the verified publisher
-- snapshot so a conversation survives rotation out of the five-item cache.
CREATE TABLE news_topics (
  id TEXT PRIMARY KEY NOT NULL,
  game TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  published INTEGER NOT NULL,
  UNIQUE (game,url)
);
--> statement-breakpoint
CREATE TABLE news_votes (
  topic TEXT NOT NULL REFERENCES news_topics(id) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  choice INTEGER NOT NULL CHECK(choice IN (0,1,2)),
  created INTEGER NOT NULL,
  counted INTEGER NOT NULL CHECK(counted IN (0,1)),
  PRIMARY KEY(topic,player)
);
--> statement-breakpoint
CREATE INDEX news_votes_player ON news_votes(player,created DESC);
--> statement-breakpoint
CREATE INDEX news_votes_recent ON news_votes(created,topic) WHERE counted=1;
--> statement-breakpoint
CREATE TABLE news_replies (
  id TEXT PRIMARY KEY NOT NULL,
  topic TEXT NOT NULL REFERENCES news_topics(id) ON DELETE CASCADE,
  author TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  client TEXT NOT NULL,
  content TEXT NOT NULL,
  created INTEGER NOT NULL,
  reply_to TEXT REFERENCES news_replies(id) ON DELETE SET NULL,
  counted INTEGER NOT NULL CHECK(counted IN (0,1)),
  UNIQUE(author,client)
);
--> statement-breakpoint
CREATE INDEX news_replies_page ON news_replies(topic,created DESC,id DESC);
--> statement-breakpoint
CREATE INDEX news_replies_parent ON news_replies(reply_to);
--> statement-breakpoint
CREATE INDEX news_replies_recent ON news_replies(created,topic) WHERE counted=1;
--> statement-breakpoint
-- Only the point of entry is kept on the existing short-lived sample.
ALTER TABLE duo_samples ADD COLUMN news TEXT NOT NULL DEFAULT '';

--> statement-breakpoint
-- Bounded publisher metadata only. Keep shared links working when a
-- headline rotates out before the first participant arrives.
ALTER TABLE news_cache ADD COLUMN history TEXT NOT NULL DEFAULT '[]';

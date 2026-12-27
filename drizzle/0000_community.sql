CREATE TABLE players (
  id TEXT PRIMARY KEY NOT NULL,
  login_key TEXT UNIQUE,
  password_hash TEXT,
  site_identity TEXT UNIQUE,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  preferences TEXT NOT NULL DEFAULT '[]',
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL,
  CHECK ((login_key IS NOT NULL AND password_hash IS NOT NULL) OR site_identity IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX sessions_expiration ON sessions(expires);
--> statement-breakpoint
CREATE INDEX sessions_player ON sessions(player);
--> statement-breakpoint
CREATE TABLE limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX limits_expiration ON limits(expires);
--> statement-breakpoint
CREATE TABLE seats (
  player TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  ticket TEXT NOT NULL UNIQUE,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  mic INTEGER NOT NULL,
  joined INTEGER NOT NULL,
  heartbeat INTEGER NOT NULL,
  room TEXT,
  deadline INTEGER,
  ready INTEGER NOT NULL DEFAULT 0,
  tag TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX queue_pick ON seats(game,mode,room,joined,player);
--> statement-breakpoint
CREATE INDEX seat_room ON seats(room);
--> statement-breakpoint
CREATE INDEX seat_heartbeat ON seats(heartbeat);
--> statement-breakpoint
CREATE INDEX seat_deadline ON seats(deadline);
--> statement-breakpoint
CREATE TABLE closed_seats (
  ticket TEXT PRIMARY KEY NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX closed_expiration ON closed_seats(expires);
--> statement-breakpoint
CREATE TABLE room_messages (
  room TEXT NOT NULL,
  ticket TEXT NOT NULL REFERENCES seats(ticket) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY(room,sender,id)
);
--> statement-breakpoint
CREATE INDEX messages_in_room ON room_messages(room,created);
--> statement-breakpoint
CREATE TABLE friends (
  a TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  b TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY(a,b), CHECK(a<b)
);
--> statement-breakpoint
CREATE INDEX friends_peer ON friends(b);
--> statement-breakpoint
CREATE TABLE messages (
  id TEXT NOT NULL,
  sender TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(sender,id)
);
--> statement-breakpoint
CREATE INDEX private_inbox ON messages(recipient,sender,seen,created);
--> statement-breakpoint
CREATE INDEX private_outbox ON messages(sender,recipient,created);
--> statement-breakpoint
CREATE TABLE library (
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  game TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  hours REAL NOT NULL,
  PRIMARY KEY(player,game)
);
--> statement-breakpoint
CREATE TABLE posts (
  id TEXT PRIMARY KEY NOT NULL,
  author TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  game TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  images TEXT NOT NULL,
  tags TEXT NOT NULL,
  video TEXT NOT NULL,
  created INTEGER NOT NULL,
  views INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX posts_time ON posts(created);
--> statement-breakpoint
CREATE INDEX posts_author ON posts(author);
--> statement-breakpoint
CREATE TABLE comments (
  id TEXT PRIMARY KEY NOT NULL,
  post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX comments_for_post ON comments(post,created);
--> statement-breakpoint
CREATE INDEX comments_author ON comments(author);
--> statement-breakpoint
CREATE TABLE votes (
  post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  vote INTEGER NOT NULL,
  PRIMARY KEY(post,player)
);
--> statement-breakpoint
CREATE TABLE reactions (
  post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(post,player,emoji)
);
--> statement-breakpoint
CREATE TABLE bookmarks (
  post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  PRIMARY KEY(player,post)
);
--> statement-breakpoint
CREATE TABLE events (
  id TEXT PRIMARY KEY NOT NULL,
  host TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  game TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL,
  capacity INTEGER NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX events_time ON events(starts);
--> statement-breakpoint
CREATE TABLE participants (
  event TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  PRIMARY KEY(event,player)
);
--> statement-breakpoint
CREATE TABLE notices (
  id INTEGER PRIMARY KEY,
  recipient TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  actor TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  target TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX notices_for_player ON notices(recipient,created);
--> statement-breakpoint
CREATE INDEX notices_for_item ON notices(target);
--> statement-breakpoint
CREATE TABLE uploads (
  path TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX uploads_by_player ON uploads(player,created);

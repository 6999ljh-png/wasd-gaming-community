-- Session-bound, short-lived rooms. A member may be in just one squad.
CREATE TABLE squads (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
  owner_session TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  region TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK(capacity BETWEEN 3 AND 5),
  require_mic INTEGER NOT NULL CHECK(require_mic IN (0,1)),
  hidden INTEGER NOT NULL CHECK(hidden IN (0,1)),
  code TEXT UNIQUE NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  completed INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX squads_expiry ON squads(expires);
--> statement-breakpoint
CREATE INDEX squad_owner_session ON squads(owner_session);
--> statement-breakpoint
CREATE INDEX squads_recruiting ON squads(hidden,game,mode,capacity,created);
--> statement-breakpoint
CREATE TABLE squad_members (
  player TEXT PRIMARY KEY NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  room TEXT NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
  admission TEXT NOT NULL UNIQUE,
  joined_session TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  mic INTEGER NOT NULL CHECK(mic IN (0,1)),
  joined INTEGER NOT NULL,
  heartbeat INTEGER NOT NULL,
  since_message INTEGER NOT NULL DEFAULT 0,
  ready_for INTEGER NOT NULL DEFAULT 0,
  keep_recent INTEGER NOT NULL DEFAULT 0 CHECK(keep_recent IN (0,1)),
  tag TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX squad_member_session ON squad_members(joined_session);
--> statement-breakpoint
CREATE INDEX squad_member_heartbeat ON squad_members(heartbeat);
--> statement-breakpoint
CREATE INDEX squad_roster ON squad_members(room,joined);
--> statement-breakpoint
CREATE TABLE squad_messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  room TEXT NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
  sender TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  body TEXT NOT NULL,
  created INTEGER NOT NULL,
  UNIQUE(room,id)
);
--> statement-breakpoint
CREATE INDEX squad_chat ON squad_messages(room,seq);
--> statement-breakpoint
CREATE TABLE squad_removed (
  room TEXT NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  PRIMARY KEY(room,player)
);
--> statement-breakpoint
CREATE TABLE squad_invites (
  id TEXT PRIMARY KEY NOT NULL,
  room TEXT NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  expires INTEGER NOT NULL,
  UNIQUE(room,recipient),
  FOREIGN KEY(a,b) REFERENCES friends(a,b) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX squad_inbox ON squad_invites(recipient,expires);
--> statement-breakpoint
CREATE INDEX squad_invite_expiry ON squad_invites(expires);

-- Existing public seats stay public. Invitations never occupy a public seat.
ALTER TABLE seats ADD COLUMN invitation TEXT;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN allow_invites INTEGER NOT NULL DEFAULT 1 CHECK(allow_invites IN (0,1));
--> statement-breakpoint
CREATE TABLE duo_invites (
  id TEXT PRIMARY KEY NOT NULL,
  sender TEXT NOT NULL UNIQUE,
  sender_session TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  game TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('casual','competitive')),
  region TEXT NOT NULL,
  mic INTEGER NOT NULL CHECK(mic IN (0,1)),
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  CHECK((a=sender AND b=recipient) OR (a=recipient AND b=sender)),
  FOREIGN KEY(a,b) REFERENCES friends(a,b) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX invites_session ON duo_invites(sender_session);
--> statement-breakpoint
CREATE INDEX invites_recipient ON duo_invites(recipient,expires);
--> statement-breakpoint
CREATE INDEX invites_expire ON duo_invites(expires);
--> statement-breakpoint
CREATE INDEX invites_pair ON duo_invites(a,b);

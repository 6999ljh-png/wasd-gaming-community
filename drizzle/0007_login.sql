-- Keep existing credentials valid. New Google-only accounts have no usable
-- local password or public login name until the owner explicitly sets one.
ALTER TABLE players ADD COLUMN password_enabled INTEGER NOT NULL DEFAULT 1 CHECK(password_enabled IN (0,1));
--> statement-breakpoint
ALTER TABLE google_proofs ADD COLUMN approval TEXT;
--> statement-breakpoint
CREATE TABLE account_confirmations (
  proof TEXT PRIMARY KEY NOT NULL,
  session TEXT NOT NULL UNIQUE REFERENCES sessions(token_hash) ON DELETE CASCADE,
  identity TEXT NOT NULL REFERENCES google_links(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('setup','delete','passkey-add','passkey-remove')),
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX confirmation_expiry ON account_confirmations(expires);
--> statement-breakpoint
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY NOT NULL,
  player TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  credential TEXT UNIQUE NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL,
  transports TEXT NOT NULL,
  created INTEGER NOT NULL,
  used INTEGER,
  revision TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX passkey_owner ON passkeys(player,created);
--> statement-breakpoint
CREATE TABLE passkey_requests (
  proof TEXT PRIMARY KEY NOT NULL,
  session TEXT REFERENCES sessions(token_hash) ON DELETE CASCADE,
  challenge TEXT NOT NULL,
  label TEXT,
  remember INTEGER NOT NULL DEFAULT 0,
  issued INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX passkey_request_expiry ON passkey_requests(expires);
--> statement-breakpoint
CREATE INDEX passkey_request_session ON passkey_requests(session);

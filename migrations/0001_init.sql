-- Keyserver schema: public keys, User IDs, and one-time email verification challenges.

CREATE TABLE keys (
  fingerprint TEXT PRIMARY KEY,
  key_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  algorithm INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  key_material BLOB NOT NULL,
  uploaded_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_keys_key_id ON keys (key_id);

CREATE TABLE uids (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fingerprint TEXT NOT NULL,
  uid TEXT NOT NULL,
  uid_lower TEXT NOT NULL DEFAULT '',
  email TEXT,
  name TEXT,
  name_lower TEXT NOT NULL DEFAULT '',
  verified INTEGER NOT NULL DEFAULT 0,
  verified_at INTEGER,
  is_primary INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (fingerprint, uid),
  FOREIGN KEY (fingerprint) REFERENCES keys (fingerprint) ON DELETE CASCADE
);

CREATE INDEX idx_uids_fingerprint ON uids (fingerprint);
CREATE UNIQUE INDEX idx_uids_primary ON uids (fingerprint) WHERE is_primary = 1;
CREATE INDEX idx_uids_email_verified ON uids (email, verified);
CREATE INDEX idx_uids_verified ON uids (verified);

CREATE TABLE verification_challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL,
  email TEXT NOT NULL,
  uid TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (fingerprint) REFERENCES keys (fingerprint) ON DELETE CASCADE
);

CREATE INDEX idx_challenges_fingerprint ON verification_challenges (fingerprint);
CREATE INDEX idx_challenges_email ON verification_challenges (email);

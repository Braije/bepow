-- be-pow POC schema (MySQL 8+)
-- Applied to an empty database by `bun run reset`.
-- A schema change means drop/recreate the database, then apply this file.
-- Epoch milliseconds are stored as BIGINT for simple JS interop.

CREATE TABLE bepow_sessions (
  id CHAR(32) NOT NULL,
  form_id VARCHAR(64) NULL,
  visitor_key CHAR(64) NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  status ENUM('open', 'solved', 'burned') NOT NULL DEFAULT 'open',
  signals JSON NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (id),
  KEY idx_sessions_visitor (visitor_key),
  KEY idx_sessions_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE bepow_challenges (
  id CHAR(32) NOT NULL,
  session_id CHAR(32) NOT NULL,
  challenge VARCHAR(128) NOT NULL,
  difficulty TINYINT UNSIGNED NOT NULL,
  expires_at BIGINT NOT NULL,
  consumed_at BIGINT NULL,
  solver_token CHAR(32) NULL,
  PRIMARY KEY (id),
  KEY idx_challenges_session (session_id),
  KEY idx_challenges_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE bepow_tickets (
  jti CHAR(32) NOT NULL,
  session_id CHAR(32) NOT NULL,
  form_id VARCHAR(64) NOT NULL,
  challenge_id CHAR(32) NOT NULL,
  payload_hash CHAR(64) NULL,
  consume_token CHAR(32) NULL,
  expires_at BIGINT NOT NULL,
  consumed_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (jti),
  KEY idx_tickets_session (session_id),
  KEY idx_tickets_expires (expires_at),
  KEY idx_tickets_consumed (consumed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE bepow_meta (
  name VARCHAR(64) NOT NULL,
  value BIGINT NOT NULL,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO bepow_meta (name, value) VALUES
  ('schema_version', 1),
  ('last_purge', 0);

CREATE TABLE bepow_visitors (
  visitor_key CHAR(64) NOT NULL,
  fingerprint_key CHAR(64) NULL,
  strikes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  lock_until BIGINT NULL,
  signals JSON NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (visitor_key),
  KEY idx_visitors_fingerprint (fingerprint_key),
  KEY idx_visitors_lock (lock_until)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

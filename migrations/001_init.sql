-- be-pow POC schema (MySQL 8+)
-- Epoch milliseconds are stored as BIGINT for simple JS interop.

CREATE TABLE IF NOT EXISTS bepow_forms (
  form_id VARCHAR(64) NOT NULL,
  strategy ENUM('store', 'forward') NOT NULL DEFAULT 'store',
  target_url VARCHAR(500) NULL,
  forward_headers JSON NULL,
  respond_with ENUM('json', 'redirect', 'passthrough') NOT NULL DEFAULT 'json',
  success_url VARCHAR(500) NULL,
  options JSON NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (form_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bepow_sessions (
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

CREATE TABLE IF NOT EXISTS bepow_challenges (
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

CREATE TABLE IF NOT EXISTS bepow_tickets (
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
  KEY idx_tickets_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bepow_visitors (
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

CREATE TABLE IF NOT EXISTS bepow_submissions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  created_at BIGINT NOT NULL,
  form_id VARCHAR(64) NOT NULL,
  payload JSON NOT NULL,
  PRIMARY KEY (id),
  KEY idx_submissions_form (form_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO bepow_forms (form_id, strategy, respond_with, success_url, created_at, updated_at)
VALUES
  ('contact_a', 'store', 'json', NULL, UNIX_TIMESTAMP() * 1000, UNIX_TIMESTAMP() * 1000),
  ('contact_b', 'store', 'json', NULL, UNIX_TIMESTAMP() * 1000, UNIX_TIMESTAMP() * 1000)
ON DUPLICATE KEY UPDATE updated_at = VALUES(updated_at);

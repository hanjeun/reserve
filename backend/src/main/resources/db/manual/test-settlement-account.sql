CREATE TABLE IF NOT EXISTS test_settlement_account (
    store_id BIGINT NOT NULL PRIMARY KEY,
    owner_id BIGINT NOT NULL,
    verification_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    last_four CHAR(4) NOT NULL,
    verified_at DATETIME(6) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS test_settlement_account_challenge (
    store_id BIGINT NOT NULL PRIMARY KEY,
    owner_id BIGINT NOT NULL,
    challenge_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    session_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    code_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    last_four CHAR(4) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    failures INT NOT NULL DEFAULT 0
) ENGINE=InnoDB;

ALTER TABLE test_settlement_payout
    ADD COLUMN (
        account_verification_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
        account_last_four CHAR(4) NULL
    );

-- 본문과 첨부는 한 번만 저장하고 각 주소에는 별도 작업과 공급자 요청 번호를 배정해요.
CREATE TABLE admin_mail_batch (
    batch_id VARCHAR(36) NOT NULL,
    admin_id BIGINT NOT NULL,
    request_id VARCHAR(36) NOT NULL,
    fingerprint CHAR(64) NOT NULL,
    local_only BOOLEAN NOT NULL,
    payload MEDIUMBLOB NULL,
    total INT NOT NULL,
    remaining INT NOT NULL,
    created_ms BIGINT NOT NULL,
    PRIMARY KEY (batch_id),
    UNIQUE KEY uk_mail_batch_request (admin_id, request_id),
    INDEX ix_mail_batch_history (admin_id, created_ms)
) ENGINE=InnoDB;

CREATE TABLE admin_mail_outbox (
    job_id VARCHAR(36) NOT NULL,
    batch_id VARCHAR(36) NOT NULL,
    ordinal_no INT NOT NULL,
    recipient VARCHAR(255) NULL,
    state VARCHAR(16) NOT NULL,
    next_ms BIGINT NOT NULL,
    relay_ms BIGINT NOT NULL,
    lease_token VARCHAR(36) NULL,
    first_attempt_ms BIGINT NULL,
    attempts INT NOT NULL DEFAULT 0,
    provider_id VARCHAR(128) NULL,
    sent_mail_id BIGINT NULL,
    reason VARCHAR(32) NULL,
    PRIMARY KEY (job_id),
    UNIQUE KEY uk_mail_job_position (batch_id, ordinal_no),
    INDEX ix_mail_job_due (state, relay_ms, next_ms),
    CONSTRAINT fk_mail_job_batch FOREIGN KEY (batch_id) REFERENCES admin_mail_batch (batch_id)
) ENGINE=InnoDB;

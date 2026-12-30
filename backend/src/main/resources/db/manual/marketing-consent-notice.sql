-- 회원 동의 이력과 연결하고 본문·수신 주소는 복제하지 않아요. 활성화 전에 키와 관련 표를 확인해요.
CREATE TABLE marketing_consent_notice (
    history_id BIGINT NOT NULL,
    due_on DATE NOT NULL,
    local_only BOOLEAN NOT NULL,
    consent_on DATE NOT NULL,
    request_id CHAR(36) NOT NULL,
    recipient_tag BINARY(32) NULL,
    payload_hash CHAR(64) NULL,
    state VARCHAR(16) NOT NULL,
    next_ms BIGINT NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    first_attempt_ms BIGINT NULL,
    lease_token CHAR(36) NULL,
    provider_id VARCHAR(128) NULL,
    reason VARCHAR(32) NULL,
    completed_ms BIGINT NULL,
    PRIMARY KEY (history_id, due_on, local_only),
    UNIQUE KEY uk_consent_notice_request (request_id),
    INDEX ix_consent_notice_due (local_only, state, next_ms),
    CONSTRAINT fk_consent_notice_history FOREIGN KEY (history_id)
        REFERENCES marketing_consent_history (marketing_consent_history_id) ON DELETE CASCADE
) ENGINE=InnoDB;

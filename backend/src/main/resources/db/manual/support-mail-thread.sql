-- 원문과 대화 연결은 담당 메일과 함께 보관한다. 기존 텍스트 본문은 그대로 둔다.
CREATE TABLE support_mail_message (
    id BIGINT NOT NULL AUTO_INCREMENT,
    inquiry_id BIGINT NULL,
    sent_mail_id BIGINT NULL,
    thread_key VARCHAR(36) NOT NULL,
    message_id VARCHAR(255) NULL,
    references_header VARCHAR(900) NULL,
    event_at DATETIME(6) NOT NULL,
    html MEDIUMTEXT NULL,
    legacy_answer BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (id),
    UNIQUE KEY uk_support_mail_message_inquiry (inquiry_id),
    UNIQUE KEY uk_support_mail_message_sent (sent_mail_id),
    INDEX ix_support_mail_message_ref (message_id),
    INDEX ix_support_mail_message_page (thread_key, event_at, id),
    CONSTRAINT fk_support_mail_message_inquiry FOREIGN KEY (inquiry_id) REFERENCES inquiry (inquiry_id) ON DELETE CASCADE,
    CONSTRAINT fk_support_mail_message_sent FOREIGN KEY (sent_mail_id) REFERENCES admin_sent_mail (id) ON DELETE CASCADE
) ENGINE=InnoDB;

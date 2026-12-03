-- 발급 당시 공개 대조 항목만 보존한다. 운영 적용은 별도 승인 후 진행한다.
CREATE TABLE IF NOT EXISTS reservation_receipt_issue (
    issue_id CHAR(36) NOT NULL PRIMARY KEY,
    issued_at DATETIME NOT NULL,
    payment_status VARCHAR(24) NOT NULL,
    amount INT NOT NULL,
    refunded_amount INT NOT NULL,
    channel_type VARCHAR(8),
    CONSTRAINT chk_receipt_issue_amount CHECK (amount > 0 AND refunded_amount >= 0 AND refunded_amount <= amount)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

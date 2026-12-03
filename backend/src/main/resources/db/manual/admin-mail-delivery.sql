CREATE TABLE admin_mail_delivery (
    request_key VARCHAR(96) NOT NULL,
    content_sha256 VARCHAR(64) NOT NULL,
    state VARCHAR(16) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    PRIMARY KEY (request_key)
) ENGINE=InnoDB;

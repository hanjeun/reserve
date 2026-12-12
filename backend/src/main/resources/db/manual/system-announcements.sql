CREATE TABLE IF NOT EXISTS system_announcement (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    author_id BIGINT NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    audience VARCHAR(16) NOT NULL,
    recipient_count BIGINT NOT NULL,
    content TEXT NOT NULL,
    published_at DATETIME(6) NOT NULL,
    UNIQUE KEY uq_system_announcement_request (author_id, request_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS system_announcement_recipient (
    member_id BIGINT NOT NULL,
    announcement_id BIGINT NOT NULL,
    read_at DATETIME(6) NULL,
    PRIMARY KEY (member_id, announcement_id),
    KEY idx_system_announcement_unread (member_id, read_at),
    CONSTRAINT fk_system_announcement_recipient_member FOREIGN KEY (member_id) REFERENCES member (member_id) ON DELETE CASCADE,
    CONSTRAINT fk_system_announcement_recipient_notice FOREIGN KEY (announcement_id) REFERENCES system_announcement (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS system_announcement_photo (
    announcement_id BIGINT NOT NULL,
    position INT NOT NULL,
    content_type VARCHAR(24) NOT NULL,
    width INT NOT NULL,
    height INT NOT NULL,
    original MEDIUMBLOB NOT NULL,
    thumbnail MEDIUMBLOB NOT NULL,
    PRIMARY KEY (announcement_id, position),
    CONSTRAINT fk_system_announcement_photo_notice FOREIGN KEY (announcement_id) REFERENCES system_announcement (id) ON DELETE CASCADE
) ENGINE=InnoDB;

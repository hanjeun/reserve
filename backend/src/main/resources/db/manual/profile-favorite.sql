CREATE TABLE IF NOT EXISTS profile_favorite (
    favorite_id BIGINT NOT NULL AUTO_INCREMENT,
    member_id BIGINT NOT NULL,
    profile_id BIGINT NOT NULL,
    PRIMARY KEY (favorite_id),
    UNIQUE KEY uk_profile_favorite (member_id, profile_id),
    KEY ix_profile_favorite_member (member_id, favorite_id),
    CONSTRAINT fk_profile_favorite_member FOREIGN KEY (member_id) REFERENCES member (member_id) ON DELETE CASCADE,
    CONSTRAINT fk_profile_favorite_profile FOREIGN KEY (profile_id) REFERENCES feed_profile (profile_id) ON DELETE CASCADE
) ENGINE=InnoDB;

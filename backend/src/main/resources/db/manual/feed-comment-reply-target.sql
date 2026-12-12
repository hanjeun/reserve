ALTER TABLE feed_comment
    ADD COLUMN reply_to_id BIGINT NULL,
    ADD INDEX ix_feed_comment_reply_target (reply_to_id),
    ADD CONSTRAINT fk_feed_comment_reply_target FOREIGN KEY (reply_to_id) REFERENCES feed_comment(comment_id) ON DELETE SET NULL;

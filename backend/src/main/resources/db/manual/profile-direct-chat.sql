-- 기존 프로필은 새 대화 요청을 받지 않는다.
ALTER TABLE feed_profile
    ADD COLUMN accepts_direct_messages BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE chat_room
    MODIFY COLUMN type ENUM('STORE', 'SUPPORT', 'DIRECT') NOT NULL,
    ADD COLUMN direct_peer_member_id BIGINT NULL,
    ADD CONSTRAINT fk_chat_room_direct_peer FOREIGN KEY (direct_peer_member_id) REFERENCES member (member_id),
    ADD CONSTRAINT uk_chat_room_direct_pair UNIQUE (member_id, direct_peer_member_id),
    ADD INDEX idx_chat_room_direct_peer (direct_peer_member_id, last_message_at);

-- 기존 첨부 사진과 두 부모의 삭제 연동을 유지한다.
ALTER TABLE support_mail_photo
    MODIFY COLUMN filename VARCHAR(255) NOT NULL,
    MODIFY COLUMN content_type VARCHAR(128) NOT NULL,
    ADD COLUMN content_id VARCHAR(255) NULL;

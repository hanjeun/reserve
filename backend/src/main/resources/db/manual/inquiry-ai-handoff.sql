-- AI 상담 이관의 출처와 같은 요청의 중복 접수를 구분한다.
ALTER TABLE inquiry
    ADD COLUMN ai_request_id VARCHAR(36) NULL,
    ADD CONSTRAINT uk_inquiry_member_ai_request UNIQUE (member_id, ai_request_id);

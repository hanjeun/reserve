-- 기본 목록의 삭제 여부와 최신순 정렬을 맞춘다. 같은 선두 열의 인덱스가 이미 있는 표는 건너뛴다.
SELECT table_name, index_name, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS index_columns
FROM information_schema.statistics
WHERE table_schema = DATABASE() AND table_name IN ('inquiry', 'admin_sent_mail')
GROUP BY table_name, index_name;

ALTER TABLE inquiry
    ADD INDEX ix_inquiry_mail_list (deleted_at, created_at, inquiry_id),
    ALGORITHM=INPLACE, LOCK=NONE;

ALTER TABLE admin_sent_mail
    ADD INDEX ix_admin_sent_mail_list (deleted_at, sent_at, id),
    ALGORITHM=INPLACE, LOCK=NONE;

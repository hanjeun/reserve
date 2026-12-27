-- 작업 이름당 한 행만 두고 복제 서버의 시계 차이를 피하기 위해 DB 시각을 사용해요.
CREATE TABLE IF NOT EXISTS scheduled_job_lease (
    job_name VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    owner_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    available_at DATETIME(6) NOT NULL,
    PRIMARY KEY (job_name)
) ENGINE=InnoDB;

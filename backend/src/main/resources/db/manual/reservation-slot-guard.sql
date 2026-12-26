-- 점유량은 reservation에서 계산하고 이 행은 트랜잭션 직렬화에만 사용해요.
CREATE TABLE IF NOT EXISTS reservation_slot_guard (
    store_id BIGINT NOT NULL,
    booking_date DATE NOT NULL,
    booking_time TIME NOT NULL,
    PRIMARY KEY (store_id, booking_date, booking_time),
    INDEX idx_reservation_slot_guard_retention (booking_date)
) ENGINE=InnoDB;

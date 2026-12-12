-- 기존 로컬 프로 시험 원장에만 적용한다. 이전 주문은 카드로 기록한다.
ALTER TABLE member_plan_gateway_test_order
    ADD COLUMN payment_brand VARCHAR(16) NOT NULL DEFAULT 'CARD' AFTER channel_key;

CREATE TABLE IF NOT EXISTS member_plan_gateway_test_order (
    member_id BIGINT NOT NULL,
    merchant_uid VARCHAR(40) NOT NULL PRIMARY KEY,
    store_id VARCHAR(80) NOT NULL,
    channel_key VARCHAR(80) NOT NULL,
    payment_brand VARCHAR(16) NOT NULL DEFAULT 'CARD',
    amount INT NOT NULL,
    policy_version VARCHAR(32) NOT NULL,
    accepted_epoch BIGINT NOT NULL,
    dispatched BOOLEAN NOT NULL DEFAULT FALSE,
    approved_epoch BIGINT NULL,
    end_epoch BIGINT NULL,
    closed_epoch BIGINT NULL,
    CONSTRAINT ck_pro_test_amount CHECK (amount > 0)
);
CREATE INDEX ix_pro_test_history ON member_plan_gateway_test_order (member_id, closed_epoch, approved_epoch, merchant_uid);
CREATE INDEX ix_pro_test_pending ON member_plan_gateway_test_order (member_id, closed_epoch, approved_epoch, accepted_epoch, merchant_uid);

CREATE TABLE IF NOT EXISTS member_plan_test_order (
    member_id BIGINT NOT NULL PRIMARY KEY,
    approved_epoch BIGINT NOT NULL,
    end_epoch BIGINT NOT NULL,
    amount INT NOT NULL,
    renew BOOLEAN NOT NULL,
    refund_state VARCHAR(16) NOT NULL,
    refund_epoch BIGINT NULL
);

CREATE TABLE IF NOT EXISTS member_plan_test_order_consent (
    member_id BIGINT NOT NULL PRIMARY KEY,
    policy_version VARCHAR(32) NOT NULL,
    terms_accepted_epoch BIGINT NOT NULL,
    renewal_consented BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS member_plan_test_past_period (
    member_id BIGINT NOT NULL,
    approved_epoch BIGINT NOT NULL,
    end_epoch BIGINT NOT NULL,
    amount INT NOT NULL,
    PRIMARY KEY (member_id, end_epoch)
);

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
    closed_epoch BIGINT NULL
);

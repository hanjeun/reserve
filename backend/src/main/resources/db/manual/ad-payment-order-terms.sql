CREATE TABLE IF NOT EXISTS advertisement_payment_order_terms (
    merchant_uid VARCHAR(255) NOT NULL PRIMARY KEY,
    policy_version VARCHAR(32) NOT NULL,
    amount INT NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    accepted_epoch BIGINT NOT NULL
);

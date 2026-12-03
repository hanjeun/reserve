ALTER TABLE member
    ADD COLUMN business_pro_until DATETIME(6) NULL,
    ADD COLUMN public_badges_visible BOOLEAN NOT NULL DEFAULT TRUE;

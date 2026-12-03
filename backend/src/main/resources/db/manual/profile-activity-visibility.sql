ALTER TABLE feed_profile
    ADD COLUMN profile_page_visibility VARCHAR(16) NULL,
    ADD COLUMN profile_posts_visibility VARCHAR(16) NULL,
    ADD COLUMN profile_comments_visibility VARCHAR(16) NULL,
    ADD COLUMN profile_stores_visibility VARCHAR(16) NULL,
    ADD COLUMN profile_reviews_visibility VARCHAR(16) NULL;

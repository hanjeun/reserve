package kr.it.reserve.feed.entity;

import jakarta.persistence.*;
import kr.it.reserve.member.entity.Member;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.DynamicUpdate;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import java.time.LocalDateTime;
import java.util.UUID;

@Entity
@DynamicUpdate
@Table(name = "feed_profile", uniqueConstraints = {
    @UniqueConstraint(name = "uk_feed_profile_member", columnNames = "member_id"),
    @UniqueConstraint(name = "uk_feed_profile_public", columnNames = "public_id"),
    @UniqueConstraint(name = "uk_feed_profile_nickname", columnNames = "nickname_key")
})
@Getter @NoArgsConstructor
public class FeedProfile implements kr.it.reserve.promotion.entity.NewsPublication.PublicProfile {
    public enum Visibility {
        PUBLIC, MEMBERS, PRIVATE;

        Visibility restrictTo(Visibility other) {
            return other != null && other.ordinal() > ordinal() ? other : this;
        }
    }

    public enum Activity { POSTS, COMMENTS, STORES, REVIEWS }

    public record ActivityVisibility(Visibility posts, Visibility comments, Visibility stores, Visibility reviews) {
        Visibility forActivity(Activity activity) {
            return switch (activity) {
                case POSTS -> posts;
                case COMMENTS -> comments;
                case STORES -> stores;
                case REVIEWS -> reviews;
            };
        }
    }

    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "profile_id") private Long id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) @JoinColumn(name = "member_id", nullable = false) private Member member;
    @Column(name = "public_id", nullable = false, length = 36, updatable = false) private String publicId;
    @Column(nullable = false, length = 30) private String nickname;
    @Column(name = "nickname_key", nullable = false, length = 120) private String nicknameKey;
    @Column(length = 160) private String bio;
    @Column(name = "use_account_avatar", nullable = false) private boolean useAccountAvatar;
    @Column(name = "custom_avatar_key", length = 1024) private String customAvatarKey;
    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "profile_visibility", length = 16) private Visibility visibility;
    @Enumerated(EnumType.STRING) @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "profile_page_visibility", length = 16) private Visibility pageVisibility;
    @Enumerated(EnumType.STRING) @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "profile_posts_visibility", length = 16) private Visibility postsVisibility;
    @Enumerated(EnumType.STRING) @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "profile_comments_visibility", length = 16) private Visibility commentsVisibility;
    @Enumerated(EnumType.STRING) @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "profile_stores_visibility", length = 16) private Visibility storesVisibility;
    @Enumerated(EnumType.STRING) @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "profile_reviews_visibility", length = 16) private Visibility reviewsVisibility;
    @Column(name = "accepts_direct_messages", nullable = false, columnDefinition = "boolean default false")
    private boolean acceptsDirectMessages;
    @Column(nullable = false) private boolean hidden;
    @Column(name = "created_at", nullable = false) private LocalDateTime createdAt;
    @Column(name = "updated_at", nullable = false) private LocalDateTime updatedAt;
    public static FeedProfile create(Member member, LocalDateTime now) {
        FeedProfile profile = new FeedProfile();
        profile.member = member; profile.publicId = UUID.randomUUID().toString(); profile.createdAt = now;
        return profile;
    }
    /** 사진 소유권을 보존하는 내부 행. 닉네임을 설정하기 전에는 공개 프로필로 사용하지 않는다. */
    public static FeedProfile mediaOwner(Member member, LocalDateTime now) {
        FeedProfile profile = create(member, now);
        profile.update("", "private-media:" + profile.publicId, "", false, now);
        return profile;
    }
    public boolean isConfigured() { return nickname != null && !nickname.isBlank(); }

    public void setAcceptsDirectMessages(boolean accepts) { this.acceptsDirectMessages = accepts; }
    public void update(String nickname, String key, String bio, boolean avatar, LocalDateTime now) {
        this.nickname = nickname; nicknameKey = key; this.bio = bio; useAccountAvatar = avatar; updatedAt = now;
    }
    public void changeAvatar(boolean accountAvatar, String customKey, LocalDateTime now) {
        if (accountAvatar && customKey != null) throw new IllegalArgumentException("Avatar sources are exclusive");
        useAccountAvatar = accountAvatar; customAvatarKey = customKey; updatedAt = now;
    }
    public Visibility getVisibility() { return pageVisibility == null ? visibility : pageVisibility; }

    public void setVisibility(Visibility audience) {
        // 이전 서버가 항목별 범위를 읽지 못해도 더 넓은 활동 목록을 반환하지 않게 한다.
        visibility = audience == null ? null : audience.restrictTo(postsVisibility).restrictTo(commentsVisibility)
                .restrictTo(storesVisibility).restrictTo(reviewsVisibility);
        pageVisibility = visibility == audience ? null : audience;
    }

    public ActivityVisibility getActivityVisibility() {
        return new ActivityVisibility(postsVisibility, commentsVisibility, storesVisibility, reviewsVisibility);
    }

    public void setActivityVisibility(ActivityVisibility activity) {
        Visibility audience = getVisibility();
        postsVisibility = activity.posts();
        commentsVisibility = activity.comments();
        storesVisibility = activity.stores();
        reviewsVisibility = activity.reviews();
        setVisibility(audience);
    }

    public Visibility activityAudience(Activity activity) {
        Visibility audience = getVisibility();
        if (audience == null) return activity == Activity.POSTS ? Visibility.PUBLIC : Visibility.PRIVATE;
        return audience.restrictTo(getActivityVisibility().forActivity(activity));
    }
    public void withdraw(LocalDateTime now) {
        hidden = true; nickname = "탈퇴한 회원"; nicknameKey = "withdrawn:" + publicId;
        acceptsDirectMessages = false;
        bio = null; useAccountAvatar = false; customAvatarKey = null; updatedAt = now;
    }
}

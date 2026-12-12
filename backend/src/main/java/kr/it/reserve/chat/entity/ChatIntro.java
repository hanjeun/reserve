package kr.it.reserve.chat.entity;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.OrderColumn;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/** 고객지원과 가게 안내를 같은 구조로 저장한다. 고객지원 설정의 중복을 막기 위해 NULL 대신 유일한 scope_key를 사용한다. */
@Entity
@Table(name = "chat_intro",
        uniqueConstraints = @UniqueConstraint(name = "uk_chat_intro_scope", columnNames = "scope_key"))
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ChatIntro {

    public static final String SUPPORT_SCOPE = "SUPPORT";

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "scope_key", length = 40, nullable = false, updatable = false)
    private String scopeKey;

    /** 가게 안내일 때만 채운다. 고객지원은 NULL. */
    @Column(name = "store_id", updatable = false)
    private Long storeId;

    /** 공지가 비어 있으면 기본 인사말을 표시한다. */
    @Column(name = "notice", length = 100)
    private String notice;

    /** 인사말 본문. {이름} 은 손님 이름으로 바뀐다. 비어 있으면 화면이 범위별 기본 문구를 쓴다. */
    @Column(name = "greeting", length = 200)
    private String greeting;

    /** 표시 이름·사진 — 고객지원만 쓴다. 가게는 가게 이름·대표 사진을 따른다(사칭 방지). */
    @Column(name = "display_name", length = 30)
    private String displayName;

    @Column(name = "avatar_url", length = 500)
    private String avatarUrl;

    /** 가게 AI 자료까지 최대 10개라 즉시 읽는다. 순서는 sort_order 로 보존한다. */
    @ElementCollection(fetch = FetchType.EAGER)
    @CollectionTable(name = "chat_intro_item", joinColumns = @JoinColumn(name = "chat_intro_id"))
    @OrderColumn(name = "sort_order")
    private List<ChatIntroItem> items = new ArrayList<>();

    @Column(name = "updated_by_member_id")
    private Long updatedByMemberId;

    /**
     * 수정 시각은 직접 기록한다 — 문답 목록만 바뀌면 엔티티 자체 컬럼은 그대로라
     * JPA 감사(@LastModifiedDate)가 갱신을 감지하지 못한다.
     */
    @Column(name = "updated_at")
    private LocalDateTime updatedAt;

    private ChatIntro(String scopeKey, Long storeId) {
        this.scopeKey = scopeKey;
        this.storeId = storeId;
    }

    public static ChatIntro forSupport() {
        return new ChatIntro(SUPPORT_SCOPE, null);
    }

    public static ChatIntro forStore(Long storeId) {
        return new ChatIntro(storeScope(storeId), storeId);
    }

    public static String storeScope(Long storeId) {
        return "STORE:" + storeId;
    }

    public static ChatIntro forStoreAi(Long storeId) {
        return new ChatIntro(storeAiScope(storeId), storeId);
    }

    public static String storeAiScope(Long storeId) {
        return "STORE_AI:" + storeId;
    }

    public static String storeAutoReplyScope(Long storeId) {
        return "STORE_AUTO_REPLY:" + storeId;
    }

    public static ChatIntro enableStoreAutoReply(Long storeId, Long ownerId) {
        var consent = new ChatIntro(storeAutoReplyScope(storeId), storeId);
        consent.replace(null, null, null, null, List.of(), ownerId);
        return consent;
    }

    /** 설정은 항상 통째로 바꾼다. 부분 수정 API 를 두지 않아 순서·개수 규칙이 한 곳에서만 검사된다. */
    public void replace(String notice, String greeting, String displayName, String avatarUrl,
                        List<ChatIntroItem> items, Long memberId) {
        this.notice = notice;
        this.greeting = greeting;
        this.displayName = displayName;
        this.avatarUrl = avatarUrl;
        this.items.clear();
        this.items.addAll(items);
        this.updatedByMemberId = memberId;
        this.updatedAt = LocalDateTime.now(Clock.systemDefaultZone());
    }
}

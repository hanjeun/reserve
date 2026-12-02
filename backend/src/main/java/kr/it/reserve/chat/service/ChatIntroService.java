package kr.it.reserve.chat.service;

import kr.it.reserve.chat.dto.ChatIntroRequest;
import kr.it.reserve.chat.dto.ChatIntroResponse;
import kr.it.reserve.chat.entity.ChatIntro;
import kr.it.reserve.chat.entity.ChatIntroItem;
import kr.it.reserve.chat.repository.ChatIntroRepository;
import kr.it.reserve.global.error.ChatException;
import kr.it.reserve.global.common.PublicId;
import kr.it.reserve.feed.news.service.StoreNewsService;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.util.FileStoragePaths;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.repository.StoreRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** 자동 문답은 화면 안내이며 서버 메시지나 미읽음 수를 만들지 않는다. */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class ChatIntroService {

    public static final int MAX_ITEMS = 5;
    public static final int MAX_NOTICE = 100;
    public static final int MAX_GREETING = 200;
    public static final int MAX_DISPLAY_NAME = 30;
    /** 고객지원 채팅 사진 보관 위치. 저장할 때 이 아래의 관리 파일인지 검사한다. */
    static final String SUPPORT_AVATAR_PREFIX = FileStoragePaths.supportAvatar();
    public static final int MAX_QUESTION = 40;
    public static final int MAX_ANSWER = 300;
    private static final Pattern FAQ_SEPARATOR = Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final Pattern FAQ_SUFFIX = Pattern.compile("(?<=[가-힣]{2})(?:은|는|이|가|을|를|에|도|요)$");
    private static final Set<String> FAQ_FILLERS = Set.of("가요", "되나", "되나요", "돼요", "있나", "있나요", "있어", "있어요", "어떻게", "알려줘", "알려주세", "해주세요", "해주세", "혹시", "가능한", "가능해", "가능", "문의", "부탁드려");

    private final ChatIntroRepository introRepository;
    private final StoreRepository storeRepository;
    private final FileStorageService fileStorageService;
    private final FileDeletionOutboxService fileDeletionOutboxService;
    private final StoreNewsService storeNewsService;

    public ChatIntroResponse getSupportIntro() {
        return introRepository.findByScopeKey(ChatIntro.SUPPORT_SCOPE)
                .map(ChatIntroResponse::from)
                .orElseGet(ChatIntroResponse::supportDefault);
    }

    public ChatIntroResponse getStoreIntro(Long storeId) {
        findExistingStore(storeId);
        return readStoreIntro(storeId);
    }

    private ChatIntroResponse readStoreIntro(Long storeId) {
        return introRepository.findByScopeKey(ChatIntro.storeScope(storeId))
                .map(ChatIntroResponse::from)
                .orElseGet(ChatIntroResponse::empty);
    }

    public ChatIntroResponse.ReplySource previewStoreReply(Member owner, Long storeId, String question) {
        requireStoreFaqAccess(owner, storeId);
        return matchStoreReply(storeId, question, false);
    }

    public ChatIntroResponse.ReplySource draftStoreReply(Member owner, Long storeId, String question) {
        requireStoreFaqAccess(owner, storeId);
        return matchStoreReply(storeId, question, true);
    }

    static void requireStoreFaqPro(Member owner) {
        if (owner == null || !owner.isBusiness() || !owner.hasPro(Instant.now())) {
            throw new ChatException("프로를 이용 중인 사업자만 답변을 미리 볼 수 있어요.", HttpStatus.FORBIDDEN);
        }
    }

    private void requireStoreFaqAccess(Member owner, Long storeId) {
        requireStoreFaqPro(owner);
        Store store = findExistingStore(storeId);
        if (store.isSuspended() || !ownsStore(owner, store)) {
            throw new ChatException("운영 중인 내 가게의 답변만 미리 볼 수 있어요.", HttpStatus.FORBIDDEN);
        }
    }

    private ChatIntroResponse.ReplySource matchStoreReply(Long storeId, String question, boolean exactOnly) {
        if (question == null || question.isBlank() || question.length() > 240) return null;
        String normalized = faqText(question);
        if (StoreFaqConditions.containsPrivateContext(normalized)
                || ReplyDraftPolicy.needsManualReview(StoreFaqConditions.withoutQuantities(normalized))) return null;
        String literal = FAQ_SEPARATOR.matcher(normalized).replaceAll("");
        if (literal.isEmpty()) return null;
        var items = readStoreIntro(storeId).items().stream().filter(item -> item.answer() != null && !item.answer().isBlank()).toList();
        var exact = items.stream().filter(item -> literal.equals(FAQ_SEPARATOR.matcher(faqText(item.question())).replaceAll(""))).toList();
        var articles = storeNewsService.replyArticles(storeId, question.strip());
        int sources = exact.size() + articles.size();
        if (sources > 1) return null;
        if (exact.size() == 1) return faqSource(storeId, exact.getFirst());
        if (articles.size() == 1) {
            var article = articles.getFirst();
            String path = PublicId.path("/benefits/", article.publicId());
            return path != null && question.strip().equals(article.title()) && article.content() != null && !article.content().isBlank()
                    ? new ChatIntroResponse.ReplySource(article.title(), article.content(), path) : null;
        }
        var conditions = StoreFaqConditions.from(normalized);
        if (exactOnly && conditions.isEmpty()) return null;

        Set<String> words = faqWords(normalized);
        var matched = items.stream().filter(item -> {
            var topics = faqWords(faqText(item.question()));
            return !topics.isEmpty() && topics.stream().allMatch(topic -> words.stream().anyMatch(word -> word.startsWith(topic)))
                    && conditions.isSupportedBy(normalized, faqText(item.question() + " " + item.answer()));
        }).toList();
        return matched.size() == 1 ? faqSource(storeId, matched.getFirst()) : null;
    }

    private static ChatIntroResponse.ReplySource faqSource(Long storeId, ChatIntroResponse.Item item) {
        return new ChatIntroResponse.ReplySource(item.question(), item.answer(), "/business?tab=chat-intro&chatIntroStore=" + storeId);
    }

    private static String faqText(String text) {
        return Normalizer.normalize(text, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
    }

    private static Set<String> faqWords(String normalized) {
        return Arrays.stream(FAQ_SEPARATOR.split(normalized)).map(word -> FAQ_SUFFIX.matcher(word).replaceFirst(""))
                .filter(word -> word.length() >= 2 && !FAQ_FILLERS.contains(word)).collect(Collectors.toSet());
    }

    private static boolean ownsStore(Member owner, Store store) {
        return owner != null && owner.isBusiness() && store.getOwner() != null && store.getOwner().getId().equals(owner.getId());
    }

    /** 사장님 본인 가게만 바꿀 수 있다. 사업자 역할이 아니면 과거 소유 관계가 남아 있어도 거절한다. */
    @Transactional
    public ChatIntroResponse updateStoreIntro(Member owner, Long storeId, ChatIntroRequest request) {
        Store store = findExistingStore(storeId);
        if (!ownsStore(owner, store)) {
            throw new ChatException("내 가게의 자동 응답만 바꿀 수 있어요.", HttpStatus.FORBIDDEN);
        }
        // 입력을 먼저 검증한다 — 틀린 요청이 빈 설정 행부터 만들지 않게.
        String notice = normalizeNotice(request.notice());
        String greeting = normalizeGreeting(request.greeting());
        List<ChatIntroItem> items = normalizeItems(request.items());
        ChatIntro intro = introRepository.findByScopeKey(ChatIntro.storeScope(storeId))
                .orElseGet(() -> introRepository.save(ChatIntro.forStore(storeId)));
        // 가게는 표시 이름·사진을 바꿀 수 없다 — 가게 이름·대표 사진을 따른다(고객지원 사칭 방지).
        intro.replace(notice, greeting, null, null, items, owner.getId());
        return ChatIntroResponse.from(intro);
    }

    /** 관리자 권한은 컨트롤러(@PreAuthorize)와 SecurityConfig(/api/admin/**)가 이중으로 막는다. */
    @Transactional
    public ChatIntroResponse updateSupportIntro(Member admin, ChatIntroRequest request) {
        if (admin == null || !admin.isAdmin()) {
            throw new ChatException("관리자만 고객지원 자동 응답을 바꿀 수 있어요.", HttpStatus.FORBIDDEN);
        }
        String notice = normalizeNotice(request.notice());
        String greeting = normalizeGreeting(request.greeting());
        String displayName = normalizeDisplayName(request.displayName());
        String avatarUrl = normalizeSupportAvatar(request.avatarUrl());
        List<ChatIntroItem> items = normalizeItems(request.items());
        ChatIntro intro = introRepository.findByScopeKey(ChatIntro.SUPPORT_SCOPE)
                .orElseGet(() -> introRepository.save(ChatIntro.forSupport()));
        String previousAvatar = intro.getAvatarUrl();
        intro.replace(notice, greeting, displayName, avatarUrl, items, admin.getId());
        // 바뀐 사진의 옛 파일은 커밋 뒤 지운다(삭제 대기열).
        if (previousAvatar != null && !previousAvatar.equals(avatarUrl)) {
            fileDeletionOutboxService.enqueue(previousAvatar, "CHAT_INTRO_AVATAR", intro.getId());
        }
        return ChatIntroResponse.from(intro);
    }

    /** 고객지원 채팅 사진 올리기 — 저장은 따로(PUT)다. 이미지 검사는 storeFile 이 한다. */
    @Transactional
    public String uploadSupportAvatar(Member admin, MultipartFile image) {
        if (admin == null || !admin.isAdmin()) {
            throw new ChatException("관리자만 고객지원 사진을 바꿀 수 있어요.", HttpStatus.FORBIDDEN);
        }
        if (image == null || image.isEmpty()) throw new ChatException("사진을 선택해주세요.");
        String key = fileStorageService.storeFile(image, SUPPORT_AVATAR_PREFIX);
        return fileStorageService.getPublicUrl(key);
    }

    private Store findExistingStore(Long storeId) {
        Store store = storeRepository.findById(storeId)
                .orElseThrow(() -> new ChatException("가게를 찾을 수 없어요.", HttpStatus.NOT_FOUND));
        if (store.isDeleted()) {
            throw new ChatException("가게를 찾을 수 없어요.", HttpStatus.NOT_FOUND);
        }
        return store;
    }

    /** 인사말은 여러 줄을 허용한다(빈 줄 = 문단). 세 줄 이상 빈 줄은 두 줄로 줄인다. 비우면 기본 문구. */
    static String normalizeGreeting(String greeting) {
        if (greeting == null) return null;
        String value = greeting.replace("\r\n", "\n").replaceAll("\n{3,}", "\n\n").strip();
        if (value.isEmpty()) return null;
        if (value.length() > MAX_GREETING) {
            throw new ChatException("인사말은 " + MAX_GREETING + "자까지 입력할 수 있어요.");
        }
        return value;
    }

    static String normalizeDisplayName(String displayName) {
        if (displayName == null) return null;
        String value = displayName.replaceAll("\\s+", " ").strip();
        if (value.isEmpty()) return null;
        if (value.length() > MAX_DISPLAY_NAME) {
            throw new ChatException("표시 이름은 " + MAX_DISPLAY_NAME + "자까지 입력할 수 있어요.");
        }
        return value;
    }

    /** 고객지원 사진은 우리가 올린 파일(support/chat 아래)만 받는다. 비우면 기본 R 로고. */
    private String normalizeSupportAvatar(String avatarUrl) {
        if (avatarUrl == null || avatarUrl.isBlank()) return null;
        String value = avatarUrl.strip();
        if (!fileStorageService.isManagedFileUnderPrefix(value, SUPPORT_AVATAR_PREFIX)) {
            throw new ChatException("올린 사진만 쓸 수 있어요. 사진을 다시 올려주세요.");
        }
        return value;
    }

    /** 공지사항은 확성기 줄 한 줄 안내라 줄바꿈·연속 공백을 한 칸으로 합친다. */
    static String normalizeNotice(String notice) {
        if (notice == null) return null;
        String value = notice.replaceAll("\\s+", " ").strip();
        if (value.isEmpty()) return null;
        if (value.length() > MAX_NOTICE) {
            throw new ChatException("공지사항은 " + MAX_NOTICE + "자까지 입력할 수 있어요.");
        }
        return value;
    }

    /**
     * 칸마다 앞뒤 공백을 지우고, 질문은 한 줄로 만든다. 답변은 줄바꿈을 살린다.
     * 같은 질문이 두 번 있으면 손님 화면에서 버튼이 겹치므로 거절한다(대소문자·공백 무시).
     */
    static List<ChatIntroItem> normalizeItems(List<ChatIntroRequest.Item> items) {
        if (items == null || items.isEmpty()) return List.of();
        if (items.size() > MAX_ITEMS) {
            throw new ChatException("자주 묻는 질문은 " + MAX_ITEMS + "개까지 등록할 수 있어요.");
        }
        List<ChatIntroItem> result = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (ChatIntroRequest.Item item : items) {
            if (item == null) throw new ChatException("질문과 답변을 입력해주세요.");
            String question = item.question() == null ? "" : item.question().replaceAll("\\s+", " ").strip();
            String answer = item.answer() == null ? "" : item.answer().replace("\r\n", "\n").strip();
            validateItemText(question, answer);
            if (!seen.add(question.toLowerCase(Locale.ROOT))) {
                throw new ChatException("같은 질문이 두 번 들어 있어요.");
            }
            result.add(new ChatIntroItem(question, answer));
        }
        return List.copyOf(result);
    }

    private static void validateItemText(String question, String answer) {
        if (question.isEmpty()) throw new ChatException("질문을 입력해주세요.");
        if (answer.isEmpty()) throw new ChatException("답변을 입력해주세요.");
        if (question.length() > MAX_QUESTION) {
            throw new ChatException("질문은 " + MAX_QUESTION + "자까지 입력할 수 있어요.");
        }
        if (answer.length() > MAX_ANSWER) {
            throw new ChatException("답변은 " + MAX_ANSWER + "자까지 입력할 수 있어요.");
        }
    }
}

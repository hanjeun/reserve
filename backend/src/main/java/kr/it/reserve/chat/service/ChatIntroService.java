package kr.it.reserve.chat.service;

import kr.it.reserve.chat.dto.ChatIntroRequest;
import kr.it.reserve.chat.dto.ChatIntroResponse;
import kr.it.reserve.chat.dto.ChatIntroResponse.ReplySource;
import kr.it.reserve.chat.dto.StoreAiKnowledge;
import kr.it.reserve.chat.entity.ChatIntro;
import kr.it.reserve.chat.entity.ChatIntroItem;
import kr.it.reserve.chat.repository.ChatIntroRepository;
import kr.it.reserve.global.error.ChatException;
import kr.it.reserve.global.common.PublicId;
import kr.it.reserve.global.ratelimit.ResourceRateLimiter;
import kr.it.reserve.feed.news.service.StoreNewsService;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.util.FileStoragePaths;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.service.MemberPlanService;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.store.repository.StoreRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** 화면 안내, 가게별 자료와 고객 자동 답변의 공개 여부를 관리한다. */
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
    private final MemberPlanService memberPlans;
    private final ResourceRateLimiter resourceLimits;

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

    public StoreAiKnowledge.Preview previewStoreReply(Member owner, Long storeId, String question) {
        requireStoreAiPlan(owner);
        requireStoreFaqOwnership(owner, storeId);
        resourceLimits.storeAi(ResourceRateLimiter.StoreAi.PREVIEW, owner.getId(), storeId);
        return matchStoreReply(storeId, question, false, readStoreAiKnowledge(storeId));
    }

    public StoreAiKnowledge getStoreAiKnowledge(Member owner, Long storeId) {
        requireStoreAiPlan(owner);
        requireStoreFaqOwnership(owner, storeId);
        return withAutoReply(owner, storeId, readStoreAiKnowledge(storeId));
    }

    @Transactional
    public StoreAiKnowledge saveStoreAiKnowledge(Member owner, Long storeId, String revision, List<ChatIntroRequest.Item> sourceItems) {
        requireStoreAiPlan(owner);
        var normalized = normalizeItems(sourceItems, StoreAiKnowledge.MAX_ITEMS, true);
        Store locked = storeRepository.findByIdForUpdate(storeId).orElseThrow(ChatIntroService::storeNotFound);
        requireStoreFaqOwnership(owner, locked);
        resourceLimits.storeAi(ResourceRateLimiter.StoreAi.SAVE, owner.getId(), storeId);

        var existing = introRepository.findByScopeKey(ChatIntro.storeAiScope(storeId));
        var previous = knowledgeOf(storeId, existing.map(ChatIntro::getItems).orElseGet(List::of));
        var next = knowledgeOf(storeId, normalized);
        if (next.revision().equals(previous.revision())) return withAutoReply(owner, storeId, previous);
        if (!previous.revision().equals(revision)) {
            throw new ChatException("다른 곳에서 답변 자료를 바꿨어요. 최신 자료를 불러온 뒤 다시 저장해주세요.", HttpStatus.CONFLICT);
        }
        var intro = existing.orElseGet(() -> introRepository.save(ChatIntro.forStoreAi(storeId)));
        intro.replace(null, null, null, null, normalized, owner.getId());
        return withAutoReply(owner, storeId, next);
    }

    @Transactional
    public StoreAiKnowledge changeStoreAutoReply(Member owner, Long storeId, boolean enabled) {
        requireStoreAiPlan(owner);
        if (!owner.isBusiness()) throw new ChatException("사업자 계정으로 고객 자동 답변을 설정해주세요.", HttpStatus.FORBIDDEN);
        var store = storeRepository.findByIdForUpdate(storeId).orElseThrow(ChatIntroService::storeNotFound);
        requireStoreFaqOwnership(owner, store);
        resourceLimits.storeAi(ResourceRateLimiter.StoreAi.SAVE, owner.getId(), storeId);
        var consent = introRepository.findByScopeKey(ChatIntro.storeAutoReplyScope(storeId));
        if (enabled) {
            var saved = consent.orElseGet(() -> introRepository.save(ChatIntro.enableStoreAutoReply(storeId, owner.getId())));
            if (!Objects.equals(owner.getId(), saved.getUpdatedByMemberId()))
                saved.replace(null, null, null, null, List.of(), owner.getId());
        } else consent.ifPresent(introRepository::delete);
        return readStoreAiKnowledge(storeId).withAutoReply(enabled);
    }

    private StoreAiKnowledge withAutoReply(Member owner, Long storeId, StoreAiKnowledge knowledge) {
        return owner.isBusiness() ? knowledge.withAutoReply(autoReplyAllowed(owner, storeId)) : knowledge;
    }

    private boolean autoReplyAllowed(Member owner, Long storeId) {
        return introRepository.existsByScopeKeyAndUpdatedByMemberId(ChatIntro.storeAutoReplyScope(storeId), owner.getId());
    }

    public record AutomaticReply(String revision, ReplySource source) { }

    public StoreAiKnowledge.Preview prepareCustomerAutoReply(Member customer, Long storeId, String question) {
        if (!isAutomaticReplyQuestion(question)) return StoreAiKnowledge.Preview.immediate(null);
        var store = storeRepository.findById(storeId).orElse(null);
        if (store == null || !customerAutoReplyEnabled(store) || Objects.equals(customer.getId(), store.getOwner().getId())) {
            return StoreAiKnowledge.Preview.immediate(null);
        }
        var knowledge = readStoreAiKnowledge(storeId);
        var items = learnedReplies(knowledge);
        String normalized = faqText(question);
        if (items.size() == 1 && faqLiteral(normalized).equals(faqLiteral(items.getFirst().question()))) {
            return StoreAiKnowledge.Preview.immediate(null);
        }
        return semanticPreview(normalized, knowledge, items);
    }

    String customerAutoReply(Store store, String question, AutomaticReply suggested) {
        if (!isAutomaticReplyQuestion(question) || !customerAutoReplyEnabled(store)) return null;
        var knowledge = readStoreAiKnowledge(store.getId());
        var items = learnedReplies(knowledge);
        // 모델이 보류한 질문은 일치하는 자료가 있어도 저장된 충돌을 덮지 않는다.
        if (suggested != null) {
            return suggested.source() != null && knowledge.revision().equals(suggested.revision())
                    && items.contains(suggested.source()) && supportsSemantic(faqText(question), suggested.source())
                    ? suggested.source().answer() : null;
        }
        if (!publicQuestion(faqText(question))) return null;
        String literal = faqLiteral(question);
        var exact = items.stream().filter(item -> literal.equals(faqLiteral(item.question()))).toList();
        var answers = exact.stream().map(ReplySource::answer).distinct().toList();
        return answers.size() == 1 ? answers.getFirst() : null;
    }

    private boolean customerAutoReplyEnabled(Store store) {
        var owner = store.getOwner();
        return !store.isPersonalRegistration() && !store.isDeleted() && store.getStatus() == StoreStatus.ACTIVE
                && owner != null && owner.isBusiness() && !owner.isDeleted() && !owner.isSuspended()
                && memberPlans.canPreviewStoreFaq(owner) && autoReplyAllowed(owner, store.getId());
    }

    private static boolean isAutomaticReplyQuestion(String question) {
        if (question == null || question.isBlank() || question.length() > 240) return false;
        String text = faqText(question);
        var lesson = StoreFaqConditions.lesson(text);
        return publicQuestion(lesson == null ? text : lesson.query());
    }

    private static List<ReplySource> learnedReplies(StoreAiKnowledge knowledge) {
        return knowledge == null ? List.of() : knowledge.items().stream()
                .map(item -> new ReplySource(item.question(), item.answer(), null)).toList();
    }

    private StoreAiKnowledge readStoreAiKnowledge(Long storeId) {
        var items = introRepository.findByScopeKey(ChatIntro.storeAiScope(storeId)).map(ChatIntro::getItems).orElseGet(List::of);
        return knowledgeOf(storeId, items);
    }

    private static StoreAiKnowledge knowledgeOf(Long storeId, List<ChatIntroItem> items) {
        return StoreAiKnowledge.of(storeId, items.stream().map(item -> new ChatIntroResponse.Item(item.getQuestion(), item.getAnswer())).toList());
    }

    private void requireStoreAiPlan(Member owner) {
        if (!memberPlans.canPreviewStoreFaq(owner)) {
            throw new ChatException("프로를 이용 중인 사업자가 가게 AI 답변을 이용할 수 있어요.", HttpStatus.FORBIDDEN);
        }
    }

    public ChatIntroResponse.ReplySource draftStoreReply(Member owner, Long storeId, String question) {
        requireStoreFaqPro(owner);
        requireStoreFaqOwnership(owner, storeId);
        return matchStoreReply(storeId, question, true, null).reply();
    }

    static void requireStoreFaqPro(Member owner) {
        if (owner == null || !owner.isBusiness() || !owner.hasPro(Instant.now())) {
            throw new ChatException("프로를 이용 중인 사업자만 답변을 미리 볼 수 있어요.", HttpStatus.FORBIDDEN);
        }
    }

    private void requireStoreFaqOwnership(Member owner, Long storeId) {
        requireStoreFaqOwnership(owner, findExistingStore(storeId));
    }

    private static void requireStoreFaqOwnership(Member owner, Store store) {
        if (store.isDeleted() || store.isPersonalRegistration()) throw storeNotFound();
        if (store.isSuspended() || store.getOwner() == null || owner.getId() == null || !owner.getId().equals(store.getOwner().getId())) {
            throw new ChatException("운영 중인 내 가게의 답변 자료만 이용할 수 있어요.", HttpStatus.FORBIDDEN);
        }
    }

    private StoreAiKnowledge.Preview matchStoreReply(Long storeId, String question, boolean exactOnly, StoreAiKnowledge knowledge) {
        var noAnswer = StoreAiKnowledge.Preview.immediate(null);
        if (question == null || question.isBlank() || question.length() > 240) return noAnswer;
        String normalized = faqText(question);
        if (!publicQuestion(normalized)) {
            if (exactOnly || StoreFaqConditions.lesson(normalized) == null) return noAnswer;
            return semanticPreview(normalized, knowledge, learnedReplies(knowledge));
        }
        String literal = faqLiteral(normalized);
        if (literal.isEmpty()) return noAnswer;
        var learned = learnedReplies(knowledge);
        var items = new ArrayList<>(learned);
        for (var item : readStoreIntro(storeId).items()) {
            if (item.answer() != null && !item.answer().isBlank() && learned.stream().noneMatch(source ->
                    source.answer().equals(item.answer()) && faqLiteral(source.question()).equals(faqLiteral(item.question())))) {
                items.add(faqSource(storeId, item));
            }
        }
        var exact = items.stream().filter(item -> literal.equals(faqLiteral(item.question()))).toList();
        var articles = storeNewsService.replyArticles(storeId, question.strip());
        int sources = exact.size() + articles.size();
        if (sources > 1) return noAnswer;
        if (exact.size() == 1) {
            var reply = exact.getFirst();
            if (learned.size() > 1 && learned.contains(reply)) {
                var semantic = semanticPreview(normalized, knowledge, learned);
                if (semantic.candidates().size() > 1) return new StoreAiKnowledge.Preview(reply, normalized, knowledge, semantic.candidates());
            }
            return StoreAiKnowledge.Preview.immediate(reply);
        }
        if (articles.size() == 1) {
            var article = articles.getFirst();
            String path = PublicId.path("/benefits/", article.publicId());
            return path != null && question.strip().equals(article.title()) && article.content() != null && !article.content().isBlank()
                    ? StoreAiKnowledge.Preview.immediate(new ReplySource(article.title(), article.content(), path)) : noAnswer;
        }
        var conditions = StoreFaqConditions.from(normalized);
        if (exactOnly && conditions.isEmpty()) return noAnswer;

        boolean learningActive = !learned.isEmpty();
        Set<String> words = faqWords(learningActive ? StoreFaqConditions.withoutQuantities(normalized) : normalized);
        var related = items.stream().filter(item -> sharesTopic(words, item, learningActive)).toList();
        var matched = related.stream().filter(item -> supports(normalized, conditions, item)).toList();
        // 세부 조건 검사로 복합 질문의 일부 문답만 남아도 단일 질문으로 바꾸지 않아요.
        boolean disambiguateByQuantity = !learningActive && !conditions.isEmpty();
        if (matched.size() == 1 && (related.size() == 1 || disambiguateByQuantity)) {
            return StoreAiKnowledge.Preview.immediate(matched.getFirst());
        }
        // 근거에 없는 조건을 발견했으면 다른 자료나 의미 검색으로 덮어쓰지 않는다.
        if (!related.isEmpty() || learned.isEmpty()) return noAnswer;

        return semanticPreview(normalized, knowledge, learned);
    }

    private static StoreAiKnowledge.Preview semanticPreview(String normalized, StoreAiKnowledge knowledge, List<ReplySource> learned) {
        if (normalized.length() > 300 || faqLiteral(normalized).isEmpty()) return StoreAiKnowledge.Preview.immediate(null);
        var lesson = StoreFaqConditions.lesson(normalized);
        String query = lesson == null ? normalized : lesson.query();
        if (!publicQuestion(query)) return StoreAiKnowledge.Preview.immediate(null);
        var candidates = learned.stream().filter(item -> publicQuestion(faqText(item.question()))
                && supportsSemantic(query, item, lesson)).toList();
        // 수업 또는 수령 방법을 한 가지로 확정할 수 없으면 다른 문답을 추측하지 않아요.
        if (lesson != null && candidates.size() != 1) return StoreAiKnowledge.Preview.immediate(null);
        return new StoreAiKnowledge.Preview(null, query, knowledge, candidates);
    }

    public ChatIntroResponse.ReplySource confirmSemanticReply(Member owner, Long storeId, StoreAiKnowledge.Preview preview, ReplySource match) {
        if (match == null || !preview.candidates().contains(match)
                || !supportsSemantic(preview.question(), match)) return null;
        // 외부 조회 중에 지우거나 새로 저장한 자료는 이전 검색 결과로 돌려주지 않는다.
        var current = getStoreAiKnowledge(owner, storeId);
        return preview.knowledge().revision().equals(current.revision()) ? match : null;
    }

    private static boolean sharesTopic(Set<String> words, ReplySource item, boolean ignoreQuantities) {
        String text = faqText(item.question());
        var topics = faqWords(ignoreQuantities ? StoreFaqConditions.withoutQuantities(text) : text);
        return !topics.isEmpty() && topics.stream().allMatch(topic -> words.stream().anyMatch(word -> word.startsWith(topic)));
    }

    private static boolean supports(String question, StoreFaqConditions conditions, ReplySource source) {
        String evidence = faqText(source.question() + " " + source.answer());
        return conditions.isSupportedBy(question, evidence)
                && StoreFaqConditions.supportsDetails(question, evidence)
                && StoreFaqConditions.supportsSemanticDetails(question, evidence);
    }

    private static boolean supportsSemantic(String question, ReplySource source) {
        var lesson = StoreFaqConditions.lesson(question);
        return supportsSemantic(lesson == null ? question : lesson.query(), source, lesson);
    }

    private static boolean supportsSemantic(String question, ReplySource source, StoreFaqConditions.Lesson lesson) {
        String evidence = faqText(source.question() + " " + source.answer());
        if (lesson != null && !lesson.supportedBy(evidence)) return false;
        if (lesson != null && !lesson.pickup()) evidence = evidence.replace("도예", "도자기");
        return StoreFaqConditions.from(question).isSupportedBy(question, evidence)
                && StoreFaqConditions.supportsSemanticDetails(question, evidence);
    }

    private static boolean publicQuestion(String normalized) {
        return !StoreFaqConditions.containsPrivateContext(normalized)
                && !ReplyDraftPolicy.needsManualReview(StoreFaqConditions.forManualReview(normalized));
    }

    private static String faqLiteral(String text) {
        return FAQ_SEPARATOR.matcher(faqText(text)).replaceAll("");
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
    @Transactional(propagation = Propagation.NEVER)
    public String uploadSupportAvatar(Member admin, MultipartFile image) {
        if (admin == null || !admin.isAdmin()) {
            throw new ChatException("관리자만 고객지원 사진을 바꿀 수 있어요.", HttpStatus.FORBIDDEN);
        }
        if (image == null || image.isEmpty()) throw new ChatException("사진을 선택해주세요.");
        String key = fileStorageService.storeFile(image, SUPPORT_AVATAR_PREFIX);
        return fileStorageService.getPublicUrl(key);
    }

    private Store findExistingStore(Long storeId) {
        Store store = storeRepository.findById(storeId).orElseThrow(ChatIntroService::storeNotFound);
        if (store.isDeleted() || store.isPersonalRegistration()) throw storeNotFound();
        return store;
    }

    private static ChatException storeNotFound() {
        return new ChatException("가게를 찾을 수 없어요.", HttpStatus.NOT_FOUND);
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
        return normalizeItems(items, MAX_ITEMS, false);
    }

    private static List<ChatIntroItem> normalizeItems(List<ChatIntroRequest.Item> items, int limit, boolean ai) {
        if (items == null || items.isEmpty()) return List.of();
        if (items.size() > limit) {
            throw new ChatException("자주 묻는 질문은 " + limit + "개까지 등록할 수 있어요.");
        }
        List<ChatIntroItem> result = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (ChatIntroRequest.Item item : items) {
            if (item == null) throw new ChatException("질문과 답변을 입력해주세요.");
            String question = item.question() == null ? "" : item.question().replaceAll("\\s+", " ").strip();
            String answer = item.answer() == null ? "" : item.answer().replace("\r\n", "\n").strip();
            validateItemText(question, answer);
            String key = ai ? faqLiteral(question) : question.toLowerCase(Locale.ROOT);
            if (key.isEmpty()) throw new ChatException("질문에 글자나 숫자를 입력해주세요.");
            if (!seen.add(key)) {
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

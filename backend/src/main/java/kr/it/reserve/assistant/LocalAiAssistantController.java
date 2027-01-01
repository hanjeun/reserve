package kr.it.reserve.assistant;

import kr.it.reserve.favorite.service.FavoriteService;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonInclude;
import kr.it.reserve.chat.dto.ReplyDraftResponse.Action;
import kr.it.reserve.chat.dto.ReplyDraftResponse.Topic;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.notification.service.ReservationNotificationService;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.annotation.PreDestroy;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import kr.it.reserve.config.util.SecurityUtil;
import kr.it.reserve.global.common.PublicId;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.common.ApiResponse;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.redis.RedisNamespace;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.reservation.dto.ReservationResponse;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.service.StoreService;
import kr.it.reserve.waiting.service.CustomerWaitingService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Conditional;
import org.springframework.core.env.Environment;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BiFunction;
import java.util.function.Supplier;
import java.util.regex.Pattern;

import static kr.it.reserve.global.error.ChatException.aiUnavailable;

@RestController
@Slf4j
@Conditional(AiAssistantAccess.Enabled.class)
@RequestMapping("/api/ai")
class LocalAiAssistantController {
    private static final int MAX_MESSAGE_LENGTH = 500;
    private static final String NO_PUBLIC_FAQ_MATCH = "공개 안내를 찾아봤지만 이 부분은 확인할 수 없어요.";
    private static final String SUPPORT_DETAILS = "어떤 내용을 담당자에게 확인하면 될까요?";
    private static final Pattern MODEL_QUESTION = Pattern.compile(
            "(?:(?:너(?:는|가)?|넌|네가|이\\s*AI(?:\\s*도우미)?(?:는|가)?)\\s*)?"
            + "(?:(?:지금|현재)\\s*)?(?:(?:사용하는|쓰는)\\s*)?"
            + "(?:(?:무슨|어떤|어느)\\s*모델(?:을)?\\s*(?:써(?:요)?|쓰니|쓰나요|사용해(?:요)?|사용하나요|이야|이에요|이니|인가요|인가)"
            + "|(?:AI\\s*)?모델(?:명|\\s*이름)?(?:은|이|을)?\\s*(?:뭐(?:야|예요|에요)?|무엇(?:이야|인가요)?|알려(?:줘|주세요)))"
            + "[\\s?!？!.。]*", Pattern.CASE_INSENSITIVE);
    private final LocalAiMcp mcp;
    private final LocalAiTurnLimits limits;
    private final OpenAiStoreSearch model;
    private final AiAssistantAccess access;
    private final CustomerWaitingService waiting;
    private final LocalAiActiveTurns activeTurns = new LocalAiActiveTurns();
    private final AiSupportOffers supportOffers = new AiSupportOffers();
    private LocalAiMetrics metrics;
    private LocalQwen qwen;
    private PublicFaqVectorIndex faqVectors;
    private AiSupportHandoffs inquiries;

    @Autowired
    LocalAiAssistantController(StoreService stores, SearchService search, ReservationService reservations, FavoriteService favorites,
            CustomerWaitingService waiting, ObjectMapper mapper, ChatService chats, ReservationNotificationService notifications,
            Environment environment, ObjectProvider<StringRedisTemplate> redis, ObjectProvider<RedisNamespace> namespace) {
        this(AiAssistantAccess.load(environment), environment, stores, search, reservations, favorites, waiting, mapper,
                redis.getIfAvailable(), namespace.getIfAvailable(), chats, notifications);
    }

    private LocalAiAssistantController(AiAssistantAccess access, Environment environment, StoreService stores, SearchService search,
            ReservationService reservations, FavoriteService favorites, CustomerWaitingService waiting,
            ObjectMapper mapper, StringRedisTemplate redis, RedisNamespace namespace, ChatService chats, ReservationNotificationService notifications) {
        this(new LocalAiMcp(stores, search, reservations, favorites, mapper, chats, notifications), access.limits(redis, namespace, environment),
                new OpenAiStoreSearch(mapper, access.apiKey(environment), access.terraEnabled(environment)), access, waiting);
    }

    LocalAiAssistantController(LocalAiMcp mcp, LocalAiTurnLimits limits, OpenAiStoreSearch model) {
        this(mcp, limits, model, AiAssistantAccess.local(Instant.EPOCH));
    }

    LocalAiAssistantController(LocalAiMcp mcp, LocalAiTurnLimits limits, OpenAiStoreSearch model, AiAssistantAccess access) {
        this(mcp, limits, model, access, null);
    }

    LocalAiAssistantController(LocalAiMcp mcp, LocalAiTurnLimits limits, OpenAiStoreSearch model,
            AiAssistantAccess access, CustomerWaitingService waiting) {
        this.mcp = mcp;
        this.limits = limits;
        this.model = model;
        this.access = access;
        this.waiting = waiting;
    }

    @Autowired
    void bindMetrics(MeterRegistry registry) {
        metrics = new LocalAiMetrics(registry);
        model.bindMetrics(metrics);
    }

    @Autowired(required = false)
    void bindLocalQwen(LocalQwen model) {
        if (access.mode() == AiAssistantAccess.Mode.LOCAL) qwen = model;
    }

    @Autowired(required = false)
    void bindPublicFaqVectors(PublicFaqVectorIndex vectors) {
        faqVectors = vectors;
    }

    @Autowired
    void bindInquiries(AiSupportHandoffs service) {
        inquiries = service;
    }

    @PreDestroy
    void close() { mcp.close(); }

    @GetMapping("/status")
    ResponseEntity<ApiResponse<Status>> status() {
        Member member = currentAssistantMember();
        boolean available = (limits.offline() || model.configured()) && limits.configured();
        boolean providerAvailable = available && !limits.offline() && limits.providerAvailable();
        var cache = member.isAdmin() && metrics != null ? metrics.cacheUsage() : null;
        LocalAiCredits.Balance balance = null;
        var credits = limits.credits(member);
        if (credits != null && available) {
            try { balance = credits.balance(member.getId()); }
            catch (LocalAiFailure unavailable) { /* 잔액 오류로 무료 조회와 기록 열람을 막지 않아요. */ }
        }
        boolean starting = available && qwen != null && qwen.starting();
        boolean ready = available && qwen != null && qwen.ready();
        return reply(new Status(available, providerAvailable ? OpenAiStoreSearch.PROVIDER_NAME : null, cache, access.pilot(),
                member.isAdmin() && !access.pilot() && limits.offline(), balance,
                ready ? "Qwen3.5 4B" : null, starting && !ready), "AI 도우미 상태를 확인했어요.");
    }

    @PostMapping("/turns")
    ResponseEntity<ApiResponse<TurnResult>> search(@Valid @RequestBody Turn turn) {
        return admitted(turn, false, (request, active) -> reply(answer(turn, request, active, null), "질문을 확인했어요."));
    }

    @PostMapping("/turns/stream")
    void stream(@Valid @RequestBody Turn turn, HttpServletResponse response) {
        stream(turn, response, false);
    }

    // 경로를 분리해 이전 서버도 로컬 전용 질문을 외부 모델로 전달할 수 없게 해요.
    @PostMapping("/turns/local/stream")
    void streamLocal(@Valid @RequestBody Turn turn, HttpServletResponse response) {
        stream(turn, response, true);
    }

    private void stream(Turn turn, HttpServletResponse response, boolean localModel) {
        admitted(turn, localModel, (request, active) -> {
            try {
                var events = new LocalAiNdjson(response, metrics);
                TurnResult result;
                try {
                    result = answer(turn, request, active, events);
                } catch (UncheckedIOException disconnected) {
                    throw disconnected;
                } catch (LocalAiFailure rejected) {
                    recordRejection(rejected);
                    events.error(rejected);
                    return null;
                } catch (BusinessException failure) {
                    recordFailure(TurnFailure.TURN_PROCESSING, failure.getStatus().value());
                    events.event("error", "status", failure.getStatus().value());
                    return null;
                } catch (RuntimeException unavailable) {
                    recordFailure(TurnFailure.TURN_INTERNAL, HttpStatus.SERVICE_UNAVAILABLE.value());
                    events.event("error", "status", HttpStatus.SERVICE_UNAVAILABLE.value());
                    return null;
                }
                events.event("done", "result", result);
            } catch (IOException | UncheckedIOException disconnected) {
                // 끊긴 응답에는 오류 이벤트를 다시 쓰지 않는다.
            }
            return null;
        });
    }

    @ExceptionHandler(LocalAiFailure.class)
    ResponseEntity<ApiResponse<Map<String, Object>>> reject(LocalAiFailure failure) {
        recordRejection(failure);
        var response = ResponseEntity.status(failure.getStatus()).cacheControl(CacheControl.noStore());
        if (failure.retryAfterSeconds() > 0) response.header("Retry-After", String.valueOf(failure.retryAfterSeconds()));
        return response.body(ApiResponse.error(failure.getMessage(),
                Map.of("code", failure.reason().name(), "retryAfterSeconds", failure.retryAfterSeconds())));
    }

    private void recordRejection(LocalAiFailure failure) {
        if (metrics != null) metrics.failure(failure.reason().name(), failure.getStatus().value());
        log.info("AI request rejected: reason={}, status={}", failure.reason(), failure.getStatus().value());
    }

    private enum TurnFailure { TURN_PROCESSING, TURN_INTERNAL }

    private void recordFailure(TurnFailure category, int status) {
        if (metrics != null) metrics.failure(category.name(), status);
        log.info("AI response failed: reason={}, status={}", category.name(), status);
    }

    private record Request(Member member, OpenAiStoreSearch.Reasoning reasoning, String currentStore, String sessionId, boolean localModel) {}

    private <T> T admitted(Turn turn, boolean localModel, BiFunction<Request, LocalAiActiveTurns.Active, T> operation) {
        Member member = currentAssistantMember();
        if (!turn.shareWithAi()) {
            throw new BusinessException("AI 도우미로 질문을 보내려면 전송에 동의해주세요.", HttpStatus.BAD_REQUEST);
        }
        if (localModel && (access.mode() != AiAssistantAccess.Mode.LOCAL || qwen == null || !qwen.ready())) {
            throw aiUnavailable();
        }
        var reasoning = OpenAiStoreSearch.Reasoning.forRequest(turn.reasoningEffort());
        String currentStore = PublicId.path("", turn.currentStorePublicId());
        if (turn.currentStorePublicId() != null && currentStore == null) {
            throw new BusinessException("가게 화면을 다시 열어주세요.", HttpStatus.BAD_REQUEST);
        }
        try (var active = activeTurns.open(member.getId(), turn.requestId())) {
            if (!limits.offline() && !model.configured()) throw aiUnavailable();
            Runnable release = limits.acquire(member.getId(), turn.requestId());
            try {
                if (!limits.configured()) throw aiUnavailable();
                active.check();
                return operation.apply(new Request(member, reasoning, currentStore, SecurityUtil.getSessionId(), localModel), active);
            } finally {
                release.run();
            }
        }
    }

    private TurnResult answer(Turn submitted, Request request, LocalAiActiveTurns.Active active, LocalAiNdjson events) {
        var turn = submitted.forLookup();
        if (!request.member().isAdmin()) return proLookup(turn, request, active, events);
        boolean offline = request.localModel() || limits.offline();
        // 명시한 공개 FAQ 범위에서만 답하고 개인 조회·문의·일반 모델로 넘기지 않아요.
        var faq = PublicFaqQuery.parse(turn.question(), mcp.help());
        if (faq.isPresent()) {
            if (supportEnabled(turn)) supportOffers.forget(request.member(), request.sessionId(), Instant.now());
            var query = faq.get();
            if (!query.searchable()) return localFaq(turn, request, active, "scope", Optional.empty());
            if (query.direct() != null) return localFaq(turn, request, active, "exact", Optional.of(query.direct()));
            if (faqVectors == null || offline && !faqVectors.onDevice()) {
                return localFaq(turn, request, active, "unavailable", Optional.empty());
            }
            return vectorFaqAnswer(turn, request, active, events, query);
        }
        // 설정·조회로 화제를 바꿔도 이전 접수 제안은 이 세션에서 폐기해요.
        if (supportEnabled(turn)) {
            var confirmation = supportConfirmation(submitted, request, active);
            if (confirmation != null) return confirmation;
        }
        var intent = turn.continuing() ? null : LocalAiMemberTools.parse(turn.question());
        if (intent != null) {
            limits.reserveLookup(request.member().getId(), turn.requestId());
            var result = lookup(turn, request, active, events, intent.tool(), intent.arguments());
            return turn.supportsChatPreferences() ? result : legacyPreferences(result);
        }
        if (!turn.continuing()) {
            if (OfflineLookup.ownFavorites(turn.question())) {
                limits.reserveLookup(request.member().getId(), turn.requestId());
                return lookup(turn, request, active, events, LocalAiMcp.MY_FAVORITES, Map.of());
            }
            var free = OfflineLookup.withoutDeposit(turn.question());
            if (free != null) {
                limits.reserveLookup(request.member().getId(), turn.requestId());
                return lookup(turn, request, active, events, free.tool(), free.arguments());
            }
            var recommendation = AssistantGuidance.recommendation(turn);
            if (recommendation != null) {
                limits.reserveLookup(request.member().getId(), turn.requestId());
                var options = lookup(turn, request, active, events, LocalAiMcp.AVAILABLE_STORES, recommendation);
                return AssistantGuidance.recommend(turn, options);
            }
            var guidance = AssistantGuidance.answer(turn, offline);
            if (guidance != null) {
                limits.reserveLookup(request.member().getId(), turn.requestId());
                active.check();
                return guidance;
            }
        }
        if (supportEnabled(turn)) {
            var response = supportAnswer(submitted, request, active, events);
            if (response != null) return response;
        }
        var named = turn.continuing() ? null : LocalAiAvailability.namedBooking(turn.question());
        Supplier<TurnResult> local = localAnswer(turn, request, active, events, named);
        if (local != null) {
            limits.reserveLookup(request.member().getId(), turn.requestId());
            active.check();
            return local.get();
        }
        if (!offline) return providerAnswer(turn, request, active, events, named);
        var read = OfflineLookup.parse(turn.question());
        // 일상적인 절차 질문은 실행·개인 조회보다 뒤에서 로컬 공개 색인만 사용해요.
        if (read == null && !turn.continuing() && faqVectors != null && faqVectors.onDevice()) {
            var guide = PublicFaqQuery.procedure(turn.question(), mcp.help());
            if (guide.isPresent()) {
                var query = guide.get();
                if (query.direct() != null) return localFaq(turn, request, active, "exact", Optional.of(query.direct()));
                return vectorFaqAnswer(turn, request, active, events, query);
            }
        }
        limits.reserveLookup(request.member().getId(), turn.requestId());
        active.check();
        if (read != null) return lookup(turn, request, active, events, read.tool(), read.arguments());
        if (!turn.continuing()) {
            var passage = mcp.dialogue.localGuide(turn.question());
            if (passage.isPresent()) return passage.get();
            if (canExplain(turn, request)) return explain(turn, request, active, events);
        }
        return AssistantGuidance.clarify(turn.question());
    }

    // 이전 탭은 알 수 없는 설정 키가 포함된 응답 전체를 거부해요.
    private static TurnResult legacyPreferences(TurnResult result) {
        var controls = result.controls();
        if (controls == null || controls.setting() == null) return result;
        return switch (controls.setting()) {
            case "chat" -> result.withControls(new LocalAiMemberTools.Controls("read", "bubble", null, 0));
            case "background", "font", "preview" -> new TurnResult(false, List.of(), List.of(),
                    "새 채팅 설정을 사용하려면 화면을 새로고침한 뒤 다시 요청해 주세요.").forMember();
            default -> result;
        };
    }

    private boolean supportEnabled(Turn turn) {
        return inquiries != null && !turn.continuing();
    }

    private TurnResult supportAnswer(Turn turn, Request request, LocalAiActiveTurns.Active active, LocalAiNdjson events) {
        boolean explicitHandoff = SupportTriage.requestsStaff(turn.question());
        var previous = turn.previous();
        if (explicitHandoff || previous != null && SUPPORT_DETAILS.equals(previous.answer())
                && SupportTriage.requestsStaff(previous.question())) {
            limits.reserveLookup(request.member().getId(), turn.requestId());
            String details = turn.question();
            if (explicitHandoff && SupportTriage.needsDetails(details)) {
                if (previous == null || SupportTriage.needsDetails(previous.question())) return TurnResult.note(SUPPORT_DETAILS);
                details = previous.question();
            }
            return offerHandoff(details, request, active, SupportTriage.staffTopic(details));
        }
        var article = turn.previous() == null ? mcp.help().exactArticle(turn.question()) : Optional.<PublicHelp.Article>empty();
        if (article.isPresent()) return localFaq(turn, request, active, "exact", article);
        var next = SupportTriage.forLiveChat(turn.question());
        if (next == null || next.action() == Action.STAFF_REVIEW && turn.supportOfferId() != null) return null;
        limits.reserveLookup(request.member().getId(), turn.requestId());
        active.check();
        return switch (next.action()) {
            case OWN_LOOKUP -> lookup(turn, request, active, events, LocalAiMcp.MY_RESERVATIONS, Map.of());
            case DECLINE_LOOKUP -> TurnResult.note("다른 회원의 예약은 조회할 수 없어요. 로그인한 본인의 예약을 확인할 수 있어요.");
            case CLARIFY -> TurnResult.note("어느 화면에서 무엇을 하다가 문제가 생겼는지 알려주세요.");
            case STAFF_REVIEW -> offerHandoff(turn.question(), request, active, next.topic());
        };
    }

    private TurnResult offerHandoff(String question, Request request, LocalAiActiveTurns.Active active, Topic topic) {
        active.check();
        if (request.sessionId() == null) return TurnResult.note("문의 접수를 이어가려면 다시 로그인해주세요.");
        boolean refund = topic == Topic.BILLING && PublicHelp.normalize(question).contains("환불");
        var offer = supportOffers.issue(request.member(), request.sessionId(), topic, question, refund, Instant.now());
        String prompt = switch (topic) {
            case BILLING -> "결제 내역을 담당자가 확인할 수 있게 문의를 접수해 드릴까요?";
            case REPORT -> "담당자가 신고 내용을 검토할 수 있도록 전달해 드릴까요?";
            case ACCOUNT -> "담당자가 계정 상황을 확인하도록 이 내용을 접수해 드릴까요?";
            default -> "이 내용을 담당자에게 전달해 드릴까요?";
        };
        return TurnResult.note(prompt + " 하루 최대 " + AiSupportHandoffs.DAILY_LIMIT + "건까지 접수할 수 있어요.")
                .withSupportOffer(new SupportOffer(offer.id(), offer.expiresAt().toEpochMilli()));
    }

    private TurnResult supportConfirmation(Turn turn, Request request, LocalAiActiveTurns.Active active) {
        var now = Instant.now();
        if (turn.supportOfferId() != null && AiSupportOffers.accepts(turn.question())) {
            var offer = supportOffers.find(request.member(), request.sessionId(), turn.supportOfferId(), now);
            if (offer == null) return TurnResult.note("접수 안내가 만료됐어요. 문의 내용을 다시 적어주세요.");
            active.check();
            var inquiry = inquiries.handOffFromAi(request.member().getId(), offer.id(), offer.topic(), offer.question(), offer.refund());
            return TurnResult.note(inquiry.map(id -> "문의가 접수되었어요.")
                    .orElse("오늘 AI 문의 접수 한도 " + AiSupportHandoffs.DAILY_LIMIT + "건을 모두 사용했어요. 한국 시간 자정 이후에 다시 접수해주세요."));
        }
        supportOffers.forget(request.member(), request.sessionId(), now);
        return turn.supportOfferId() != null && AiSupportOffers.declines(turn.question())
                ? TurnResult.note("문의 접수를 취소했어요.") : null;
    }

    private Supplier<TurnResult> localAnswer(Turn turn, Request request, LocalAiActiveTurns.Active active,
                                            LocalAiNdjson events, LocalAiAvailability.NamedBooking named) {
        if (turn.continuing()) return null;
        var clock = LocalAiCalculator.clockOffset(turn.question());
        if (clock != null) return () -> clock;
        if (LocalAiStoreQuestions.refine(turn.question())) {
            var ids = LocalAiSearchContext.previousStores(turn.previous());
            if (turn.searchContext() == null || ids.isEmpty()) {
                return () -> TurnResult.note("어느 가게 목록에서 찾을까요? 지역이나 가게 이름을 알려주세요.");
            }
            String region = turn.searchContext().region();
            return () -> lookup(turn, request, active, events, LocalAiMcp.STORES,
                    Map.of("keyword", OfflineLookup.WITHOUT_DEPOSIT, "region", region == null ? "" : region),
                    new LocalAiStoreQuestions.VisibleStores(ids));
        }
        var hours = LocalAiStoreQuestions.hours(turn.question(), ServiceTime.today());
        if (hours != null) {
            String storeKey = hours.resolve(turn);
            if (storeKey == null) return () -> TurnResult.note("어느 가게인지 이름을 알려주세요.");
            return () -> lookup(turn, request, active, events, LocalAiMcp.DETAILS, Map.of("store", storeKey), hours);
        }
        var search = LocalAiStoreQuestions.availability(turn, ServiceTime.today(),
                (tool, args) -> lookup(turn, request, active, events, tool, args));
        if (search != null) return search;
        if (MODEL_QUESTION.matcher(turn.question().strip()).matches()) {
            return () -> TurnResult.note("사용 중인 모델명은 확인할 수 없어요.");
        }
        if (LocalAiWaiting.isPersonalQuestion(turn.question())) return () -> {
            active.check();
            if (waiting == null) throw aiUnavailable();
            if (events != null) events.event("phase", "phase", "list_my_waiting");
            var result = LocalAiWaiting.mine(waiting, request.member());
            active.check();
            return result;
        };
        var proposal = LocalAiBooking.route(turn, ServiceTime.today(), mcp::directStoreKey,
                args -> lookup(turn, request, active, events, LocalAiMcp.AVAILABILITY, args));
        if (proposal != null) return proposal;
        var changedParty = LocalAiAvailability.selectedPartyChange(turn);
        if (changedParty != null) return () -> lookup(turn, request, active, events, LocalAiMcp.AVAILABILITY, changedParty);
        var changedTime = LocalAiAvailability.selectedTimeChange(turn);
        if (changedTime != null) return () -> {
            if (changedTime.time() == null) return TurnResult.note("예약 시간을 다시 알려주세요.");
            if (changedTime.needsPeriod()) return LocalAiAvailability.clarifyPeriod(turn.searchContext(), changedTime.date());
            return lookup(turn, request, active, events, LocalAiMcp.AVAILABILITY,
                    LocalAiAvailability.availabilityArgs("@selected", changedTime.date(), null, changedTime.time(), true));
        };
        String namedResult = LocalAiAvailability.namedPreviousResult(turn);
        if (namedResult != null) return () -> lookup(turn, request, active, events, LocalAiMcp.AVAILABILITY,
                LocalAiAvailability.availabilityArgs(namedResult, null, null, true));
        var exactHelp = mcp.help().exactAnswer(turn.question(), turn.previous());
        if (exactHelp.isPresent()) return exactHelp::get;
        var timed = LocalAiAvailability.timedLookup(turn.question());
        String timedStore = timed == null ? null : mcp.directStoreKey(timed.store());
        if (timedStore != null) return () -> {
            if (timed.time() == null) return TurnResult.note("예약 시간을 다시 알려주세요.");
            return lookup(turn, request, active, events, LocalAiMcp.AVAILABILITY,
                    LocalAiAvailability.availabilityArgs(timedStore, timed.date(), timed.guests(), timed.time(), false));
        };
        var direct = LocalAiAvailability.directLookup(turn, named);
        String store = direct == null ? null : mcp.directStoreKey(direct.store());
        if (store == null) return null;
        return () -> {
            var result = lookup(turn, request, active, events, LocalAiMcp.AVAILABILITY,
                    LocalAiAvailability.availabilityArgs(store, direct.date(), null, direct.reuseConditions()));
            return direct.completion() ? result.withMessage("예약은 가게 페이지에서 신청해주세요.\n" + result.message()) : result;
        };
    }

    // 프로 미리보기는 무료 조회만 허용하고 관리자 실행 도구와 제공자 경로에 진입하지 않아요.
    private TurnResult proLookup(Turn turn, Request request, LocalAiActiveTurns.Active active, LocalAiNdjson events) {
        limits.reserveLookup(request.member().getId(), turn.requestId());
        active.check();
        // 공개 FAQ 요청은 검색어나 개인 조회로 다시 해석하지 않아요.
        var faq = PublicFaqQuery.parse(turn.question(), mcp.help());
        if (faq.isPresent()) {
            var query = faq.get();
            if (!query.searchable()) return faqResult(turn, request, active, "scope", Optional.empty());
            if (query.direct() != null) return faqResult(turn, request, active, "exact", Optional.of(query.direct()));
            return TurnResult.note(NO_PUBLIC_FAQ_MATCH);
        }
        var read = OfflineLookup.parse(turn.question());
        if (read != null && switch (read.tool()) {
            case LocalAiMcp.STORES, LocalAiMcp.POSTS, LocalAiMcp.DETAILS, LocalAiMcp.MY_RESERVATIONS, LocalAiMcp.MY_FAVORITES -> true;
            default -> false;
        }) {
            return lookup(turn, request, active, events, read.tool(), read.arguments());
        }
        if (read == null && !turn.continuing()) {
            var passage = mcp.dialogue.localGuide(turn.question());
            if (passage.isPresent()) return passage.get();
        }
        if (canExplain(turn, request)) return explain(turn, request, active, events);
        return TurnResult.note("프로 미리보기에서는 가게와 공개 글, 내 예약과 찜을 조회할 수 있어요. 신청이나 변경은 해당 화면에서 확인해 주세요.");
    }

    private static boolean canExplain(Turn turn, Request request) {
        return request.localModel() ? AssistantGuidance.localQuestion(turn.question()) : AssistantGuidance.generalExplanation(turn.question());
    }

    private TurnResult explain(Turn turn, Request request, LocalAiActiveTurns.Active active, LocalAiNdjson events) {
        if (qwen == null || !qwen.ready()) {
            if (request.localModel()) throw aiUnavailable();
            return TurnResult.explanation();
        }
        String text = active.callModel(() -> request.localModel()
                        ? qwen.chat(turn.question(), PublicFaqQuery.modelHistory(turn.previous(), mcp.help()))
                        : qwen.explain(turn.question(), turn.reasoningEffort()),
                () -> { if (events != null) events.heartbeat(); });
        if (text != null) return TurnResult.localExplanation(text);
        if (request.localModel()) throw aiUnavailable();
        return TurnResult.explanation();
    }

    private TurnResult providerAnswer(Turn turn, Request request, LocalAiActiveTurns.Active active,
                                      LocalAiNdjson events, LocalAiAvailability.NamedBooking named) {
        AiLocationGuard.requireSafe(turn);
        var previous = PublicFaqQuery.modelHistory(turn.previous(), mcp.help());
        var evidence = mcp.help().forQuestion(turn.question(), previous);
        boolean verifyFirst = PublicHelp.requiresVerification(turn.question(), previous, evidence);
        OpenAiStoreSearch.Answer answer;
        try {
            answer = active.callModel(() -> {
                long memberId = request.member().getId();
                var credits = limits.credits(request.member());
                if (credits != null) credits.requireAvailable(memberId);
                limits.reserveProvider(memberId, turn.requestId());
                var result = events == null
                        ? model.respond(turn, request.currentStore() != null, evidence, mcp, request.reasoning())
                        : model.stream(turn, request.currentStore() != null, evidence, mcp, request.reasoning(),
                                verifyFirst, active::watchBody, text -> { active.check(); events.event("delta", "text", text); });
                if (credits != null) {
                    credits.record(memberId, turn.requestId(), LocalAiCredits.units(result.model(), result.usage()));
                }
                return result;
            }, () -> { if (events != null) events.heartbeat(); });
        } catch (LocalAiFailure rejected) {
            if (rejected.stopsProvider()) limits.stopForCredits();
            if (rejected.reason() == LocalAiFailure.Reason.PROVIDER_MAINTENANCE) limits.pauseForProviderAccess();
            throw rejected;
        }
        var call = answer.tool();
        if (call == null) {
            return PublicHelp.answer(answer.text(), evidence, verifyFirst, turn.continuing());
        }
        var args = call.arguments();
        if (LocalAiCalculator.NAME.equals(call.name())) return LocalAiCalculator.answer(turn.question(), args);
        if (PublicDialogue.TOOL.equals(call.name())) {
            return mcp.dialogue.answer(turn.question(), args.get("reply"));
        }
        if (LocalAiMcp.HELP.equals(call.name()) || LocalAiMemberTools.internal(call.name())) throw aiUnavailable();
        if (named != null && LocalAiMcp.AVAILABILITY.equals(call.name())) {
            String exact = mcp.directStoreKey(named.store());
            if (exact != null) {
                // 모델이 해석한 조건보다 사용자가 직접 적은 가게와 날짜를 우선한다.
                args = new LinkedHashMap<>(args);
                args.put("store", exact);
                if (named.date() != null) args.put("date", named.date());
            }
        }
        if (LocalAiMcp.AVAILABILITY.equals(call.name()) || LocalAiMcp.AVAILABLE_STORES.equals(call.name())) {
            args = LocalAiAvailability.preserveExactTime(turn.question(), args);
        }
        var result = lookup(turn, request, active, events, call.name(), args);
        if (events == null && !verifyFirst && !answer.text().isEmpty() && (LocalAiMcp.STORES.equals(call.name()) || LocalAiMcp.POSTS.equals(call.name()))) {
            result = result.withMessage(PublicHelp.withoutCitations(answer.text()) + "\n\n" + result.message());
        }
        return result;
    }

    private TurnResult vectorFaqAnswer(Turn turn, Request request, LocalAiActiveTurns.Active active,
                                       LocalAiNdjson events, PublicFaqQuery question) {
        var cached = faqVectors.cached(question.text());
        if (cached.isPresent()) return localFaq(turn, request, active, "cache", cached);
        if (!faqVectors.onDevice()) AiLocationGuard.requireSafe(question.text());
        Runnable heartbeat = () -> { if (events != null) events.heartbeat(); };
        if (!faqVectors.ready() && !active.callModel(faqVectors::recoverReadiness, heartbeat)) {
            return localFaq(turn, request, active, "unavailable", Optional.empty());
        }
        var found = active.callModel(() -> {
            if (faqVectors.onDevice()) limits.reserveLookup(request.member().getId(), turn.requestId());
            else limits.reserveProvider(request.member().getId(), turn.requestId());
            try {
                return faqVectors.find(question);
            } catch (RuntimeException failure) {
                log.warn("Public FAQ vector search failed: type={}", failure.getClass().getSimpleName());
                return null;
            }
        }, heartbeat);
        return faqResult(turn, request, active, found == null ? "unavailable" : "retrieval", found == null ? Optional.empty() : found);
    }

    private TurnResult localFaq(Turn turn, Request request, LocalAiActiveTurns.Active active,
                                String route, Optional<PublicHelp.Article> article) {
        limits.reserveLookup(request.member().getId(), turn.requestId());
        active.check();
        return faqResult(turn, request, active, route, article);
    }

    private TurnResult faqResult(Turn turn, Request request, LocalAiActiveTurns.Active active, String route,
                                 Optional<PublicHelp.Article> article) {
        if (metrics != null) metrics.publicFaq(route, article.isPresent());
        if (article.isPresent()) return PublicHelp.excerpts(List.of(article.get()));
        if ("unavailable".equals(route)) return TurnResult.note("지금은 공개 FAQ를 검색할 수 없어요. 고객지원에서 확인해주세요.");
        if ("scope".equals(route)) return TurnResult.note("공개 FAQ에서 확인하기 어려운 질문이에요. 개별 처리가 필요하면 고객지원에서 확인할 수 있어요.").forMember();
        return TurnResult.note(NO_PUBLIC_FAQ_MATCH);
    }

    private TurnResult lookup(Turn turn, Request request, LocalAiActiveTurns.Active active, LocalAiNdjson events,
            String tool, Map<String, Object> arguments) {
        return lookup(turn, request, active, events, tool, arguments, null);
    }

    private TurnResult lookup(Turn turn, Request request, LocalAiActiveTurns.Active active, LocalAiNdjson events,
            String tool, Map<String, Object> arguments, LocalAiStoreQuestions.Focus focus) {
        active.check();
        // 모델도 직전 대화나 공개 가게명으로 개인 조회를 시작할 수 없어요.
        if (LocalAiMcp.MY_RESERVATIONS.equals(tool) && !OfflineLookup.ownReservations(turn.question())
                || LocalAiMcp.MY_FAVORITES.equals(tool) && !OfflineLookup.ownFavorites(turn.question())) {
            return TurnResult.note("개인 내역은 조회하지 않았어요. 확인할 항목을 알려주세요.");
        }
        java.util.function.Consumer<String> report = name -> { if (events != null) events.event("phase", "phase", name); };
        var result = focus == null
                ? mcp.call(request.member(), request.currentStore(), turn.searchContext(), tool, arguments, report, active::check)
                : mcp.callWithFocus(request.member(), request.currentStore(), turn.searchContext(), tool, arguments, report, active::check, focus);
        active.check();
        if (LocalAiMcp.MY_RESERVATIONS.equals(tool)) {
            var day = OfflineLookup.visitDay(turn.question(), ServiceTime.today());
            if (day != null) {
                var matches = result.reservations().stream().filter(row -> day.toString().equals(row.date())).toList();
                String message = matches.isEmpty() ? "최근 신청한 예약에서 " + day + " 방문 건을 찾지 못했어요."
                        : day + "에 방문하는 예약이에요.";
                return new TurnResult(false, List.of(), List.of(), message, matches, List.of()).forMember();
            }
        }
        return result;
    }

    @PostMapping("/turns/{requestId}/stop")
    ResponseEntity<Void> stop(@PathVariable UUID requestId) {
        activeTurns.stop(currentAssistantMember().getId(), requestId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    private Member currentAssistantMember() {
        Member member = SecurityUtil.getCurrentMember();
        if (access.allows(member)) return member;
        boolean localPro = access.mode() == AiAssistantAccess.Mode.LOCAL && member.getId() != null && member.isBusiness()
                && !member.isAccountProtected() && member.hasPro(Instant.now()) && limits.offline();
        if (!localPro) throw new BusinessException("AI 도우미를 사용할 권한이 없어요.", HttpStatus.FORBIDDEN);
        return member;
    }

    private static <T> ResponseEntity<ApiResponse<T>> reply(T value, String message) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(value, message));
    }

    record Turn(@NotNull UUID requestId, @NotBlank @Size(max = MAX_MESSAGE_LENGTH) String question,
                @JsonAlias("shareWithOpenAi") boolean shareWithAi, String reasoningEffort, @Valid PreviousTurn previous, @Size(max = 36) String currentStorePublicId,
                @Valid LocalAiSearchContext searchContext, @Size(max = 2_000) String resumeText, UUID supportOfferId,
                boolean supportsChatPreferences) {
        Turn(UUID requestId, String question, boolean shareWithAi, String reasoningEffort, PreviousTurn previous, String currentStorePublicId) {
            this(requestId, question, shareWithAi, reasoningEffort, previous, currentStorePublicId, null);
        }

        Turn(UUID requestId, String question, boolean shareWithAi, String reasoningEffort, PreviousTurn previous, String currentStorePublicId,
                LocalAiSearchContext searchContext) {
            this(requestId, question, shareWithAi, reasoningEffort, previous, currentStorePublicId, searchContext, null);
        }

        Turn(UUID requestId, String question, boolean shareWithAi, String reasoningEffort, PreviousTurn previous, String currentStorePublicId,
                LocalAiSearchContext searchContext, String resumeText) {
            this(requestId, question, shareWithAi, reasoningEffort, previous, currentStorePublicId, searchContext, resumeText, null);
        }

        Turn(UUID requestId, String question, boolean shareWithAi, String reasoningEffort, PreviousTurn previous, String currentStorePublicId,
                LocalAiSearchContext searchContext, String resumeText, UUID supportOfferId) {
            this(requestId, question, shareWithAi, reasoningEffort, previous, currentStorePublicId, searchContext, resumeText, supportOfferId, false);
        }

        boolean continuing() { return resumeText != null && !resumeText.isEmpty(); }

        // 가게 이름 앞의 호칭만 구분하고 문의 원문과 확인 응답은 보존해요.
        Turn forLookup() {
            String text = AssistantGuidance.withoutAddress(question);
            return text.equals(question) ? this : new Turn(requestId, text, shareWithAi, reasoningEffort, previous,
                    currentStorePublicId, searchContext, resumeText, supportOfferId, supportsChatPreferences);
        }
    }

    record PreviousTurn(@NotBlank @Size(max = MAX_MESSAGE_LENGTH) String question, @NotBlank @Size(max = 800) String answer,
                        Boolean availabilityLookup) {
        PreviousTurn {
            availabilityLookup = Boolean.TRUE.equals(availabilityLookup);
        }
        PreviousTurn(String question, String answer) { this(question, answer, false); }
    }

    record Status(boolean available, String providerName, LocalAiMetrics.CacheUsage cache, boolean pilot, boolean localAutomation,
                  LocalAiCredits.Balance credits, @JsonInclude(JsonInclude.Include.NON_NULL) String localModel,
                  @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean localModelLoading) {
        Status(boolean available, String providerName, LocalAiMetrics.CacheUsage cache, boolean pilot) {
            this(available, providerName, cache, pilot, false, null, null, false);
        }
        Status(boolean available, String providerName, LocalAiMetrics.CacheUsage cache) {
            this(available, providerName, cache, false);
        }
    }

    record TurnResult(boolean needsCondition, List<StoreMatch> stores, List<PostMatch> posts, String message,
                      List<ReservationSummary> reservations, List<HelpSource> sources, LocalAiSearchContext searchContext,
                      boolean privateData, @JsonInclude(JsonInclude.Include.NON_NULL) BookingDraft bookingDraft,
                      @JsonInclude(JsonInclude.Include.NON_NULL) ReservationAction reservationAction,
                      @JsonInclude(JsonInclude.Include.NON_NULL) SupportOffer supportOffer,
                      @JsonInclude(JsonInclude.Include.NON_NULL) LocalAiMemberTools.Controls controls,
                      @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean deviceExplanation,
                      @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean localExplanation) {
        TurnResult(boolean needsCondition, List<StoreMatch> stores, List<PostMatch> posts, String message,
                   List<ReservationSummary> reservations, List<HelpSource> sources, LocalAiSearchContext searchContext,
                   boolean privateData, BookingDraft bookingDraft, ReservationAction reservationAction,
                   SupportOffer supportOffer, LocalAiMemberTools.Controls controls) {
            this(needsCondition, stores, posts, message, reservations, sources, searchContext, privateData,
                    bookingDraft, reservationAction, supportOffer, controls, false, false);
        }

        static TurnResult explanation() {
            return new TurnResult(false, List.of(), List.of(),
                    "무료 모드에서 일반 상식 질문에 답하려면 이 기기에서 한국어 모델을 사용할 수 있어야 해요.",
                    List.of(), List.of(), null, true, null, null, null, null, true, false);
        }

        static TurnResult localExplanation(String text) {
            return new TurnResult(false, List.of(), List.of(), text, List.of(), List.of(), null, true,
                    null, null, null, null, false, true);
        }
        TurnResult(boolean needsCondition, List<StoreMatch> stores, List<PostMatch> posts, String message,
                   List<ReservationSummary> reservations, List<HelpSource> sources, LocalAiSearchContext searchContext) {
            this(needsCondition, stores, posts, message, reservations, sources, searchContext, false, null, null, null, null);
        }
        TurnResult(boolean needsCondition, List<StoreMatch> stores, List<PostMatch> posts, String message, List<ReservationSummary> reservations, List<HelpSource> sources) {
            this(needsCondition, stores, posts, message, reservations, sources, null);
        }
        TurnResult(boolean needsCondition, List<StoreMatch> stores, List<PostMatch> posts, String message) {
            this(needsCondition, stores, posts, message, List.of(), List.of());
        }
        TurnResult withMessage(String text) { return new TurnResult(needsCondition, stores, posts, text, reservations, sources, searchContext, privateData, bookingDraft, reservationAction, supportOffer, controls); }
        TurnResult withSearchContext(LocalAiSearchContext context) { return new TurnResult(needsCondition, stores, posts, message, reservations, sources, context, privateData, bookingDraft, reservationAction, supportOffer, controls); }
        TurnResult forMember() { return new TurnResult(needsCondition, stores, posts, message, reservations, sources, searchContext, true, bookingDraft, reservationAction, supportOffer, controls); }
        TurnResult withControls(LocalAiMemberTools.Controls action) {
            return new TurnResult(false, List.of(), List.of(), message, List.of(), List.of(), null, true, null, null, null, action);
        }
        TurnResult withBookingDraft(BookingDraft draft) {
            return new TurnResult(needsCondition, stores, posts, message, reservations, sources, searchContext, privateData, draft, reservationAction, supportOffer, controls);
        }
        TurnResult withReservationAction(ReservationAction action) {
            return new TurnResult(needsCondition, stores, posts, message, reservations, sources, searchContext, true, bookingDraft, action, supportOffer, controls);
        }
        TurnResult withSupportOffer(SupportOffer offer) {
            return new TurnResult(needsCondition, stores, posts, message, reservations, sources, searchContext, privateData, bookingDraft, reservationAction, offer, controls);
        }
        static TurnResult note(String message) { return new TurnResult(true, List.of(), List.of(), message); }
    }

    record BookingDraft(String storePublicId, String date, String time, int guests, long expiresAt) {}

    record ReservationAction(String kind, String keyword, String time, Integer guests, long expiresAt) {}
    record SupportOffer(UUID id, long expiresAt) {}

    record HelpSource(String title, String path) {}

    record ReservationSummary(String storeName, String date, String time, String status) {
        private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");

        static ReservationSummary from(ReservationResponse booking) {
            return new ReservationSummary(booking.getStoreName(), booking.getReservationDate().toString(),
                    booking.getReservationTime().format(TIME), booking.getStatus());
        }
    }

    record PostMatch(String type, String publicId, String title, String description) {}

    record StoreAvailability(String date, int guests, String fromTime, String untilTime, boolean dayBooking,
                             boolean available, List<String> times, int totalTimes, String notice) {}

    record StoreMatch(String publicId, String name, String address, String mainImageUrl, StoreAvailability availability,
                      boolean verifiedBusiness, @JsonInclude(JsonInclude.Include.NON_NULL) Integer noShowDeposit) {
        StoreMatch(String publicId, String name, String address, String mainImageUrl, StoreAvailability availability, boolean verifiedBusiness) {
            this(publicId, name, address, mainImageUrl, availability, verifiedBusiness, null);
        }
        StoreMatch(String publicId, String name, String address, String mainImageUrl) {
            this(publicId, name, address, mainImageUrl, null, false);
        }
        static StoreMatch from(StoreResponse store) {
            return from(store, null);
        }
        static StoreMatch from(StoreResponse store, StoreAvailability availability) {
            return new StoreMatch(store.getPublicId(), store.getName(), store.getAddress(), store.getMainImageUrl(),
                    availability, store.isVerifiedBusiness(), availability == null ? null : store.getNoShowDeposit());
        }
    }
}

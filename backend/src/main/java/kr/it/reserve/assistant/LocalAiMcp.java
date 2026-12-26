package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.modelcontextprotocol.common.McpTransportContext;
import io.modelcontextprotocol.server.McpServer;
import io.modelcontextprotocol.server.McpStatelessServerHandler;
import io.modelcontextprotocol.server.McpStatelessSyncServer;
import io.modelcontextprotocol.spec.McpSchema;
import io.modelcontextprotocol.spec.McpStatelessServerTransport;
import kr.it.reserve.chat.service.ChatService;
import kr.it.reserve.notification.service.ReservationNotificationService;
import kr.it.reserve.favorite.service.FavoriteService;
import kr.it.reserve.global.common.PublicId;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.global.error.StoreException;
import kr.it.reserve.member.dto.MemberBadges;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.reservation.service.ReservationService;
import kr.it.reserve.search.SearchFilter;
import kr.it.reserve.search.SearchService;
import kr.it.reserve.store.dto.StoreResponse;
import kr.it.reserve.store.service.StoreService;
import org.springframework.http.HttpStatus;
import reactor.core.publisher.Mono;

import java.time.Duration;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;
import java.util.function.Function;

import static kr.it.reserve.assistant.LocalAiAssistantController.*;
import static kr.it.reserve.global.error.ChatException.aiUnavailable;

/** 로컬 관리자 채팅만 사용하는 프로세스 내부 MCP 전송. 브라우저와 모델에 서버 주소를 노출하지 않는다. */
final class LocalAiMcp implements AutoCloseable {
    static final String STORES = "search_stores";
    static final String POSTS = "search_public_posts";
    static final String AVAILABILITY = "get_store_availability";
    static final String AVAILABLE_STORES = "search_available_stores";
    static final String MY_RESERVATIONS = "list_my_reservations";
    static final String MY_FAVORITES = "list_my_favorite_stores";
    static final String DETAILS = "get_store_details";
    static final String HELP = "search_help";
    private static final int LIMIT = 5;
    private static final String VERSION = "2025-11-25";
    private static final Duration TIMEOUT = Duration.ofSeconds(10);
    private static final DateTimeFormatter HOURS = DateTimeFormatter.ofPattern("HH:mm");
    private final Transport transport = new Transport();
    private final McpStatelessSyncServer server;
    private final ObjectMapper mapper;
    private final StoreService stores;
    private final PublicHelp help;
    final PublicDialogue dialogue;
    private final AtomicLong sequence = new AtomicLong();
    private final List<McpSchema.Tool> catalog;
    private final List<McpSchema.Tool> modelTools;

    LocalAiMcp(StoreService stores, SearchService posts, ReservationService reservations, FavoriteService favorites, ObjectMapper mapper) {
        this(stores, posts, reservations, favorites, mapper, null, null);
    }

    LocalAiMcp(StoreService stores, SearchService posts, ReservationService reservations, FavoriteService favorites,
               ObjectMapper mapper, ChatService chats, ReservationNotificationService notifications) {
        this.mapper = mapper;
        this.stores = stores;
        help = new PublicHelp(mapper);
        dialogue = new PublicDialogue(mapper, help.articles());
        var filter = Map.of("type", List.of("string", "null"), "maxLength", 80);
        var query = Map.of("type", "string", "minLength", 1, "maxLength", 80);
        var storeTool = tool(STORES, "가게 검색", "가게 이름·종류와 지역으로 공개 가게를 검색해요.",
                Map.of("keyword", filter, "region", filter), List.of("keyword", "region"));
        var postTool = tool(POSTS, "공개 게시글·혜택 검색", "가게명이나 주제로 글을 찾아요. 홍보·혜택은 promotions, 공개 피드는 feed, 종류가 없으면 all이에요.",
                Map.of("keyword", Map.of("type", "string", "maxLength", 80),
                        "scope", Map.of("type", "string", "enum", List.of("promotions", "feed", "all"))), List.of("keyword", "scope"));
        var detailsTool = tool(DETAILS, "가게 상세 정보", "공개 주소·영업시간·예약 조건과 가게의 현재 웨이팅 팀 수를 확인해요. 본인 대기 순서는 공개 팀 수와 달라요. 현재 화면의 가게는 @current, 대화에서 고른 가게는 @selected예요.",
                Map.of("store", query), List.of("store"));
        var helpTool = tool(HELP, "RESERVE 이용 도움말", "사이트의 공개 목차에서 질문의 뜻에 맞는 항목 ID 또는 검색어를 query로 보내면 발행한 원문과 출처를 읽어요. "
                + "점주가 운영할 가게를 올리는 절차와 고객이 목록에 없는 가게를 제안하는 절차를 구분해요.\n" + help.directory(),
                Map.of("query", query), List.of("query"));
        var date = Map.of("type", List.of("string", "null"), "pattern", "^(today|tomorrow|day_after_tomorrow|[0-9]{4}-[0-9]{2}-[0-9]{2})$");
        var guests = Map.of("type", List.of("integer", "null"), "description", "요청한 인원 그대로 전달해요. 앱은 한 번에 1~20명을 받아요.");
        var time = Map.of("type", List.of("string", "null"), "pattern", "^([01][0-9]|2[0-3]):[0-5][0-9]$",
                "description", "정확히 한 시각을 확인할 때는 fromTime과 untilTime에 같은 HH:mm을 전달해요.");
        var period = Map.of("type", List.of("string", "null"), "enum", java.util.Arrays.asList("evening", "any", null));
        var reuseConditions = Map.of("type", "boolean");
        var availabilityTool = tool(AVAILABILITY, "예약 가능 시간", "지정한 가게 이름·공개 ID, 현재 화면 @current, 선택한 가게 @selected의 예약 여부를 확인해요. 다른 가게를 같은 조건으로 조회하면 reuseConditions=true, 빠진 조건은 null이에요.",
                Map.of("store", query, "date", date, "guests", guests, "fromTime", time, "untilTime", time, "period", period,
                        "reuseConditions", reuseConditions), List.of("store", "date", "guests", "fromTime", "untilTime", "period", "reuseConditions"));
        var availableStoresTool = tool(AVAILABLE_STORES, "예약 가능한 가게 검색", """
                공개 가게의 잔여 자리를 확인해요. 날짜가 있으면 지역과 종류가 비어 있어도 조회할 수 있어요.
                제한 없이 추천할 때는 keyword와 region을 null로 보내세요. 이전 지역이나 종류를 풀 때는 reuseConditions=false로 두고 유지할 날짜·인원·시간을 전달해요. 시간은 HH:mm이에요.
                """,
                Map.of("keyword", filter, "region", filter, "date", date, "guests", guests, "fromTime", time, "untilTime", time, "period", period,
                        "reuseConditions", reuseConditions), List.of("keyword", "region", "date", "guests", "fromTime", "untilTime", "period", "reuseConditions"));
        var myReservationsTool = tool(MY_RESERVATIONS, "내 최근 예약", "로그인한 본인이 최근 신청한 예약을 최대 5건 조회해요. 가게와 방문 일시, 상태를 앱에서 보여줘요.", Map.of(), List.of());
        var myFavoritesTool = tool(MY_FAVORITES, "내 관심 가게", "로그인한 본인이 최근 저장한 공개 가게를 최대 5곳 보여줘요.", Map.of(), List.of());
        var settingsTool = tool(LocalAiMemberTools.READ, "내 화면 설정", "현재 브라우저에서 선택한 화면과 채팅 설정을 표시해요.",
                Map.of("setting", Map.of("type", "string", "enum", LocalAiMemberTools.SETTINGS)), List.of("setting"));
        var changeTool = tool(LocalAiMemberTools.CHANGE, "설정 변경 확인", "선택한 설정을 바꾸기 전에 이 브라우저에서 확인해요.",
                Map.of("setting", Map.of("type", "string", "enum", LocalAiMemberTools.OPTIONS.keySet().stream().sorted().toList()),
                        "value", Map.of("type", "string", "enum", LocalAiMemberTools.OPTIONS.values().stream()
                                .flatMap(List::stream).distinct().sorted().toList())), List.of("setting", "value"));
        var unreadTool = tool(LocalAiMemberTools.UNREAD, "안 읽은 메시지", "현재 계정의 안 읽은 메시지와 예약 알림 수를 확인해요.",
                Map.of(), List.of());
        var replyTool = tool(LocalAiMemberTools.REPLY, "답장할 대화 선택", "직접 선택한 대화의 답장 작성을 시작해요.", Map.of(), List.of());
        server = McpServer.sync(transport).serverInfo("reserve-local", "1.0").immediateExecution(true)
                .validateToolInputs(true)
                .toolCall(replyTool, (context, request) -> result(LocalAiMemberTools.chooseReply((Member) context.get("member"))))
                .toolCall(settingsTool, (context, request) -> result(LocalAiMemberTools.settings(
                        (Member) context.get("member"), text(request.arguments(), "setting"), null)))
                .toolCall(changeTool, (context, request) -> result(LocalAiMemberTools.settings(
                        (Member) context.get("member"), text(request.arguments(), "setting"), text(request.arguments(), "value"))))
                .toolCall(unreadTool, (context, request) -> result(LocalAiMemberTools.unread(
                        (Member) context.get("member"), chats, notifications)))
                .toolCall(storeTool, (context, request) -> {
                    String keyword = text(request.arguments(), "keyword"), region = text(request.arguments(), "region");
                    if (OfflineLookup.WITHOUT_DEPOSIT.equals(keyword)) {
                        var candidates = context.get("focus") instanceof LocalAiStoreQuestions.VisibleStores visible
                                ? refreshPublicStores(visible.ids(), (Work) context.get("work"))
                                : stores.findPublicWithoutDeposit(region.isEmpty() ? null : region, LIMIT);
                        var matches = candidates.stream()
                                .filter(store -> store.getNoShowDeposit() == null || store.getNoShowDeposit() == 0)
                                .map(StoreMatch::from).toList();
                        String message = matches.isEmpty() ? "예약금이 없는 가게를 찾지 못했어요."
                                : matches.size() == 1 ? "예약금이 없는 가게예요. “내일 두 명”처럼 방문일과 인원을 알려주세요."
                                : "예약금이 없는 가게예요. “첫 번째 가게 내일 2명”처럼 말씀하시면 빈자리를 확인할게요.";
                        return result(new TurnResult(false, matches, List.of(), message));
                    }
                    if (keyword.isEmpty() && region.isEmpty()) return result(TurnResult.note("어떤 가게나 지역을 찾고 계세요?"));
                    var scope = new StoreService.SearchScope(null, null, region.isEmpty() ? null : region);
                    var found = stores.searchStoresPaged(scope, keyword.isEmpty() ? null : keyword, "rating", 0, LIMIT, null, null);
                    var matches = found.stream().map(StoreMatch::from).toList();
                    String message = matches.isEmpty() ? "이 조건에 맞는 가게를 찾지 못했어요." : "이 조건에 맞는 가게 " + matches.size() + "곳을 찾았어요.";
                    return result(new TurnResult(false, matches, List.of(), message));
                })
                .toolCall(postTool, (context, request) -> result(findPosts(posts, text(request.arguments(), "keyword"), text(request.arguments(), "scope"))))
                .toolCall(detailsTool, (context, request) -> result(withPublicStore(stores, context, text(request.arguments(), "store"), store -> {
                    if (context.get("focus") instanceof LocalAiStoreQuestions.Hours hours) {
                        return new TurnResult(false, List.of(StoreMatch.from(store)), List.of(),
                                store.getName() + "\n" + hours.answer(store, ServiceTime.today()));
                    }
                    String publicId = PublicId.path("", store.getPublicId());
                    return publicId != null && store.getWaitingTeams() == null && acceptsWaiting(store)
                            ? withPublicStore(stores, context, publicId, LocalAiMcp::describeStore) : describeStore(store);
                })))
                .toolCall(helpTool, (context, request) -> result(help.lookup(text(request.arguments(), "query"))))
                .toolCall(availabilityTool, (context, request) -> result(availability(stores, reservations, context, request.arguments())))
                .toolCall(availableStoresTool, (context, request) -> result(LocalAiAvailability.search(stores, reservations,
                        request.arguments(), (LocalAiSearchContext) context.get("prior"), (Work) context.get("work"))))
                .toolCall(myReservationsTool, (context, request) -> {
                    if (!(context.get("member") instanceof Member member)) throw aiUnavailable();
                    var bookings = reservations.getMyReservations(member, 0, LIMIT, null, null, "recent").stream()
                            .map(ReservationSummary::from).toList();
                    String message = bookings.isEmpty() ? "신청한 예약이 없어요." : "최근 신청한 예약이에요.";
                    return result(new TurnResult(false, List.of(), List.of(), message, bookings, List.of()).forMember());
                })
                .toolCall(myFavoritesTool, (context, request) -> {
                    if (!(context.get("member") instanceof Member member)) throw aiUnavailable();
                    var matches = favorites.getRecentPublicStores(member, LIMIT).stream()
                            .map(store -> new StoreMatch(store.getPublicId(), store.getName(), store.getAddress(), store.getMainImageUrl(), null,
                                    MemberBadges.hasVisibleStoreVerification(store.getOwner(), store.isPersonalRegistration())))
                            .toList();
                    String message = matches.isEmpty() ? "저장한 공개 가게가 없어요." : "최근 저장한 관심 가게예요.";
                    return result(new TurnResult(false, matches, List.of(), message).forMember());
                })
                .build();
        try {
            var hello = rpc(McpTransportContext.EMPTY, "initialize", Map.of("protocolVersion", VERSION, "capabilities", Map.of(),
                    "clientInfo", Map.of("name", "reserve-chat", "version", "1.0")));
            var initialized = mapper.valueToTree(hello);
            if (!VERSION.equals(initialized.path("protocolVersion").asText()) || !initialized.path("capabilities").has("tools")) {
                throw aiUnavailable();
            }
            transport.handler.handleNotification(McpTransportContext.EMPTY,
                    new McpSchema.JSONRPCNotification("2.0", "notifications/initialized", Map.of())).block(TIMEOUT);
            catalog = mapper.convertValue(rpc(McpTransportContext.EMPTY, "tools/list", Map.of()), McpSchema.ListToolsResult.class).tools().stream()
                    .sorted(Comparator.comparing(McpSchema.Tool::name)).toList();
            // 기기 설정과 메시지 건수는 사용자 요청을 직접 해석한 경우에만 처리해요.
            modelTools = catalog.stream().filter(tool -> !LocalAiMemberTools.internal(tool.name())).toList();
        } catch (RuntimeException failure) {
            server.close();
            throw failure;
        }
    }

    List<McpSchema.Tool> modelTools() { return modelTools; }
    PublicHelp help() { return help; }

    TurnResult call(Member member, String currentStore, String name, Map<String, Object> arguments) {
        return call(member, currentStore, null, name, arguments);
    }

    TurnResult call(Member member, String currentStore, LocalAiSearchContext prior, String name, Map<String, Object> arguments) {
        return call(member, currentStore, prior, name, arguments, phase -> {}, () -> {});
    }

    TurnResult call(Member member, String currentStore, LocalAiSearchContext prior, String name, Map<String, Object> arguments,
            Consumer<String> report, Runnable check) {
        return callWithFocus(member, currentStore, prior, name, arguments, report, check, null);
    }

    TurnResult callWithFocus(Member member, String currentStore, LocalAiSearchContext prior, String name, Map<String, Object> arguments,
            Consumer<String> report, Runnable check, LocalAiStoreQuestions.Focus focus) {
        if (catalog.stream().noneMatch(tool -> tool.name().equals(name))) throw aiUnavailable();
        var work = new Work(report, check);
        var scope = new LinkedHashMap<String, Object>();
        scope.put("member", member);
        scope.put("work", work);
        if (currentStore != null) scope.put("currentStore", currentStore);
        if (prior != null) scope.put("prior", prior);
        if (focus != null) scope.put("focus", focus);
        if (AVAILABILITY.equals(name)) {
            // 이전 호출 형식이 보낸 시간 하한만으로도 같은 조회를 수행한다.
            arguments = new LinkedHashMap<>(arguments);
            arguments.putIfAbsent("untilTime", null);
            arguments.putIfAbsent("period", null);
            arguments.putIfAbsent("reuseConditions", false);
        }
        var context = McpTransportContext.create(scope);
        if (!AVAILABLE_STORES.equals(name) && !AVAILABILITY.equals(name)) work.start(name);
        Object response;
        try {
            response = rpc(context, "tools/call", Map.of("name", name, "arguments", arguments));
        } finally {
            // MCP가 중지 예외를 프로토콜 오류로 감싸도 요청 소유자에게는 중지 상태를 돌려준다.
            check.run();
        }
        var result = mapper.valueToTree(response);
        if (result.path("isError").asBoolean() || !result.path("structuredContent").isObject()) throw aiUnavailable();
        var turn = mapper.convertValue(result.get("structuredContent"), TurnResult.class);
        return turn.withSearchContext(LocalAiSearchContext.afterTool(prior, name, arguments, turn));
    }

    private List<StoreResponse> refreshPublicStores(List<String> ids, Work work) {
        var matches = new ArrayList<StoreResponse>(LIMIT);
        for (String id : ids) {
            work.start(STORES);
            try {
                matches.add(stores.getStoreByPublicId(UUID.fromString(id)));
            } catch (StoreException missing) {
                if (missing.getStatus() != HttpStatus.NOT_FOUND) throw missing;
            }
        }
        return matches;
    }

    static final class Work {
        private final Consumer<String> report;
        private final Runnable check;
        private String lastPhase;
        Work(Consumer<String> report, Runnable check) { this.report = report; this.check = check; }
        void start(String phase) {
            check.run();
            if (!phase.equals(lastPhase)) {
                report.accept(phase);
                lastPhase = phase;
            }
        }
    }

    private Object rpc(McpTransportContext context, String method, Map<String, ?> params) {
        long id = sequence.incrementAndGet();
        var response = transport.handler.handleRequest(context,
                new McpSchema.JSONRPCRequest("2.0", method, id, params)).block(TIMEOUT);
        if (response == null || !Long.valueOf(id).equals(response.id()) || response.error() != null) throw aiUnavailable();
        return response.result();
    }

    private static McpSchema.Tool tool(String name, String title, String description, Map<String, ?> fields, List<String> required) {
        return McpSchema.Tool.builder(name, Map.of("type", "object", "properties", fields, "required", required, "additionalProperties", false))
                .title(title).description(description)
                .annotations(new McpSchema.ToolAnnotations(title, true, false, true, false, null)).build();
    }

    private static String text(Map<String, Object> args, String field) {
        return args.get(field) instanceof String value ? value.strip() : "";
    }

    private static boolean acceptsWaiting(StoreResponse store) {
        return List.of("ONSITE", "REMOTE", "BOTH").contains(String.valueOf(store.getWaitingIntakeMode()));
    }

    private static TurnResult describeStore(StoreResponse store) {
        var lines = new ArrayList<String>();
        lines.add(store.getName());
        if (store.getAddress() != null && !store.getAddress().isBlank()) {
            String detail = store.getAddressDetail();
            lines.add("주소는 " + store.getAddress() + (detail == null || detail.isBlank() ? "" : " " + detail) + "예요.");
        }
        if (store.getOpenTime() != null && store.getCloseTime() != null) {
            lines.add("등록된 영업시간은 %s~%s예요.".formatted(store.getOpenTime().format(HOURS), store.getCloseTime().format(HOURS)));
        }
        if (Boolean.FALSE.equals(store.getReservationEnabled())) {
            lines.add("현재 예약을 받지 않아요.");
        } else {
            if (store.getBookingDeadlineHours() != null && store.getBookingDeadlineHours() > 0) {
                lines.add("방문 %d시간 전까지 예약할 수 있어요.".formatted(store.getBookingDeadlineHours()));
            }
            if (store.getNoShowDeposit() != null && store.getNoShowDeposit() > 0) {
                lines.add("예약금이 %,d원이에요. 결제·환불 조건은 예약 화면에서 확인할 수 있어요."
                        .formatted(store.getNoShowDeposit()));
            }
        }
        if (acceptsWaiting(store)) {
            String intake = switch (store.getWaitingIntakeMode()) {
                case "ONSITE" -> "현장에서";
                case "REMOTE" -> "앱에서";
                default -> "앱과 현장에서";
            };
            lines.add(Boolean.TRUE.equals(store.getWaitingPaused()) ? "웨이팅 접수가 일시 중지됐어요." : "웨이팅은 " + intake + " 접수해요.");
            if (store.getWaitingTeams() != null) lines.add("지금 대기·호출 중인 팀은 " + store.getWaitingTeams() + "팀이에요.");
        } else if ("OFF".equals(store.getWaitingIntakeMode())) {
            lines.add("고객 웨이팅 접수를 제공하지 않아요.");
        }
        lines.add("가게 상세 페이지는 아래에서 열 수 있어요.");
        return new TurnResult(false, List.of(StoreMatch.from(store)), List.of(), String.join("\n", lines));
    }

    private static TurnResult withPublicStore(StoreService stores, McpTransportContext context, String storeKey, Function<StoreResponse, TurnResult> found) {
        if ("@selected".equals(storeKey)) {
            if (!(context.get("prior") instanceof LocalAiSearchContext prior) || prior.storePublicId() == null) return TurnResult.note("대화에서 고른 가게가 없어요. 가게 이름을 알려주세요.");
            storeKey = prior.storePublicId();
        }
        if ("@current".equals(storeKey)) {
            if (!(context.get("currentStore") instanceof String id)) return TurnResult.note("지금 보고 있는 가게를 확인할 수 없어요. 가게 이름을 알려주세요.");
            storeKey = id;
        }
        if (storeKey.isBlank()) return TurnResult.note("어느 가게를 찾고 계세요?");
        String publicId = PublicId.path("", storeKey);
        if (publicId != null) {
            StoreResponse store;
            try {
                store = stores.getStoreByPublicId(UUID.fromString(publicId));
            } catch (StoreException missing) {
                if (missing.getStatus() != HttpStatus.NOT_FOUND) throw missing;
                return TurnResult.note("지금 공개된 가게를 찾지 못했어요. 가게 이름을 알려주세요.");
            }
            return found.apply(store);
        }
        var exact = exactNames(stores, storeKey);
        if (exact.size() == 1) return found.apply(exact.getFirst());
        if (!exact.isEmpty()) return chooseStore(exact);
        if (context.get("focus") instanceof LocalAiStoreQuestions.Hours) {
            return TurnResult.note("가게 이름을 정확히 알려주세요.");
        }
        var matches = stores.searchStoresPaged(storeKey, "rating", 0, LIMIT, null, null);
        if (matches.isEmpty()) return TurnResult.note("해당 이름의 가게를 찾지 못했어요. 가게 이름을 다시 알려주세요.");
        if (matches.getTotalElements() > 1) return chooseStore(matches.getContent());
        return found.apply(matches.getContent().getFirst());
    }

    private static List<StoreResponse> exactNames(StoreService stores, String name) {
        var matches = stores.findPublicByExactName(name, LIMIT + 1);
        if (matches.size() > LIMIT) return matches;
        var sameCase = matches.stream().filter(store -> name.equals(store.getName())).toList();
        return sameCase.isEmpty() ? matches : sameCase;
    }

    private static TurnResult chooseStore(List<StoreResponse> stores) {
        return new TurnResult(true, stores.stream().limit(LIMIT).map(StoreMatch::from).toList(),
                List.of(), "어느 가게인지 이름이나 주소로 골라주세요.");
    }

    String directStoreKey(String name) {
        if ("@selected".equals(name)) return name;
        var exact = exactNames(stores, name);
        if (exact.size() == 1) return exact.getFirst().getPublicId();
        return exact.isEmpty() ? null : name;
    }

    private static TurnResult availability(StoreService stores, ReservationService reservations, McpTransportContext context, Map<String, Object> args) {
        String storeKey = text(args, "store");
        var prior = (LocalAiSearchContext) context.get("prior");
        boolean selected = "@selected".equals(storeKey) || prior != null && prior.storePublicId() != null
                && (prior.storePublicId().equalsIgnoreCase(storeKey) || "@current".equals(storeKey) && prior.storePublicId().equals(context.get("currentStore")));
        var inherited = selected || Boolean.TRUE.equals(args.get("reuseConditions")) ? prior : null;
        return LocalAiAvailability.withWindow(args, inherited, window -> {
            var result = withPublicStore(stores, context, storeKey,
                    store -> LocalAiAvailability.single(store, reservations, window, (Work) context.get("work")));
            if (result.stores().isEmpty()) return result;
            String resolved = result.stores().size() == 1 ? result.stores().getFirst().publicId() : null;
            boolean sameStore = selected && prior != null;
            String keyword = sameStore ? prior.keyword() : resolved == null ? storeKey : null;
            return result.withSearchContext(window.context(resolved, keyword, sameStore ? prior.region() : null));
        });
    }

    private static TurnResult findPosts(SearchService search, String keyword, String requestedScope) {
        if (keyword.isEmpty()) return TurnResult.note("어느 가게나 주제의 게시글을 찾으세요?");
        var scopes = switch (requestedScope) {
            case "promotions" -> List.of("benefits");
            case "feed" -> List.of("feed");
            case "all" -> List.of("benefits", "feed");
            default -> throw aiUnavailable();
        };
        String subject = "promotions".equals(requestedScope) ? "공개 홍보 글" : "feed".equals(requestedScope) ? "공개 피드 글" : "공개 글";
        var found = new LinkedHashMap<String, PostMatch>();
        boolean incomplete = false;
        var terms = keyword.equals("리저브") || keyword.equalsIgnoreCase("reserve") ? List.of("리저브", "RESERVE") : List.of(keyword);
        for (String term : terms) {
            for (String scope : scopes) {
                var response = search.publicSearch(term, LIMIT, new SearchFilter(scope, null, null, null));
                for (var group : response.groups()) {
                    if (!scope.equals(group.key())) continue;
                    if (group.error() != null) { incomplete = true; continue; }
                    for (var item : group.items()) {
                        if (found.size() < LIMIT) found.putIfAbsent(item.path(),
                                new PostMatch(item.type(), item.publicId(), item.title(), item.description()));
                    }
                }
                if (found.size() == LIMIT) break;
            }
            if (found.size() == LIMIT) break;
        }
        String message = found.isEmpty() ? (incomplete ? "지금은 공개 글을 모두 조회할 수 없어요. 잠시 후 다시 시도해주세요."
                : "‘" + keyword + "’에 맞는 " + subject + "을 찾지 못했어요.")
                : "‘" + keyword + "’에 맞는 " + subject + " " + found.size() + "개를 찾았어요." + (incomplete ? " 일부 결과는 잠시 조회할 수 없어요." : "");
        return new TurnResult(false, List.of(), List.copyOf(found.values()), message);
    }

    private static McpSchema.CallToolResult result(TurnResult turn) {
        return McpSchema.CallToolResult.builder().addTextContent(turn.message()).structuredContent(turn).build();
    }

    @Override public void close() { server.close(); }

    private static final class Transport implements McpStatelessServerTransport {
        private McpStatelessServerHandler handler;
        @Override public void setMcpHandler(McpStatelessServerHandler handler) { this.handler = handler; }
        @Override public Mono<Void> closeGracefully() { return Mono.empty(); }
    }
}

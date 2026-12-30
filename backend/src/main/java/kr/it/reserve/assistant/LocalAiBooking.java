package kr.it.reserve.assistant;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static kr.it.reserve.assistant.LocalAiAssistantController.BookingDraft;
import static kr.it.reserve.assistant.LocalAiAssistantController.ReservationAction;
import static kr.it.reserve.assistant.LocalAiAssistantController.Turn;
import static kr.it.reserve.assistant.LocalAiAssistantController.TurnResult;

final class LocalAiBooking {
    static final String CLOCK_TIME = "(?:(?<period>오전|오후)\\h*)?(?<hour>[0-9]{1,2})"
            + "(?::(?<colonMinute>[0-9]{2})|\\h*시(?:\\h*(?:(?<spokenMinute>[0-9]{1,2})\\h*분|(?<half>반)))?)";
    private static final String PLEASE = "(?:줘요?|주세요|줄래요?|줄\\h*수\\h*있(?:어요|어|나요|을까요)|주실\\h*수\\h*있(?:나요|을까요))";
    private static final Pattern CREATE = Pattern.compile("예약(?:을)?\\h*(?:좀\\h*)?(?:(?:해|잡아)\\h*" + PLEASE
            + "|부탁(?:해요|해|드려요|합니다))\\h*[?？!.]*$");
    private static final Pattern AVAILABLE = Pattern.compile("(?:예약\\h*)?(?:가능(?:해요?|한가요|할까요|할까|한지\\h*알려\\h*줘)?"
            + "|예약할\\h*수\\h*있(?:어|어요|나요|을까요)|(?<=명|인|시|분|반|예약)\\h*(?:돼요?|되나요))\\h*[?？!.]*$");
    private static final Pattern GUARDED = Pattern.compile("자동(?:으로)?|[다라으되나기하리릴열있없일이비]면|거든|"
            + "(?:가능|오픈|취소|발생|열릴)\\h*시(?:\\h|$)|경우|(?:날|될|할|릴|을|는)\\h*때|"
            + "말고|대신|하지\\h*(?:마|말|않)|안\\h*(?:해|예약|취소|변경)|알림|취소표");
    private static final Pattern STOP_REQUEST = Pattern.compile(
            "(?:신청|예약|접수)(?:을|는|은)?하지(?:마|말아|마세)(?:요|줘요?|주세요)?$");
    private static final Pattern CHANGE_REQUEST = Pattern.compile("예약.*(?:취소|수정|변경|바꿔|옮겨)"
            + "(?:\\h*(?:해\\h*)?" + PLEASE + "|하지\\h*(?:마|말아)(?:\\h*줘)?)?\\h*[?？!.]*$");
    private static final Pattern PARTY_REPLY = Pattern.compile("[0-9]{1,9}\\h*(?:명|인)(?:으로|로|이요|요|은|는|이면|면)?[?？!.]*");
    private static final String PERIOD_PROMPT = "오전과 오후 중 언제 예약할까요? 시간대를 알려주세요.";
    private static final String PARTY_PROMPT = "몇 명이 방문하시나요? 인원만 알려주시면 빈자리를 확인할게요.";
    private static final String RECOMMENDED_PARTY_PROMPT = "가게와 날짜, 시각은 추천 일정으로 정해 뒀어요. 방문 인원만 알려주세요. 아직 신청하지 않았어요.";
    private static final String HALF_PROMPT = "‘반’을 말씀하셨나요? 앞서 말씀하신 시각이 맞다면 오전 또는 오후를 알려주세요.";
    private static final Pattern REQUEST = Pattern.compile(
            "(?:(?:그럼|그러면|네)\\h+)?" + CLOCK_TIME + "\\h*(?:으로|로|에)?\\h*" + CREATE.pattern());
    private static final Pattern MANAGE = Pattern.compile("(?:(?<firstGuests>[0-9]{1,9})\\h*(?:명|인)(?:으로|로)\\h+"
            + "|(?:내|제|나의)\\h*|(?<store>[\\p{L}\\p{N} ._-]{1,80}?)\\h+)?예약(?:을|은)?\\h*"
            + "(?:(?:" + CLOCK_TIME + "|(?<guests>[0-9]{1,9})\\h*(?:명|인))\\h*(?:으로|로)\\h*)?(?<verb>취소|변경|수정|바꿔|옮겨)"
            + "\\h*(?<ending>(?:해\\h*)?" + PLEASE + "|해(?:요)?|하고\\h*싶어(?:요)?)?\\h*[?？!.]*");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");
    private static final Duration DRAFT_LIFETIME = Duration.ofMinutes(10);

    private LocalAiBooking() {}

    static record RequestedTime(String value) {}
    record NamedRequest(String store, String date, String time, Integer guests) {}

    static Supplier<TurnResult> route(Turn turn, LocalDate today, Function<String, String> resolve,
                                      Function<Map<String, Object>, TurnResult> lookup) {
        if (turn.continuing()) return null;
        String text = LocalAiBookingTerms.normalized(turn.question());
        var guide = LocalAiWaiting.actionGuide(text);
        if (guide != null) return () -> guide;
        var action = manage(text);
        if (action != null) return () -> TurnResult.note("CANCEL".equals(action.kind())
                ? "취소할 예약이 몇 번인가요?" : "변경할 예약이 몇 번인가요?").withReservationAction(action);
        if (CHANGE_REQUEST.matcher(text).find()) return () -> TurnResult.note(
                "예약을 변경하거나 취소하지 않았어요. 원하는 작업을 하나만 알려주세요. 시각은 오전·오후를 구분해 주세요.").forMember();
        String compact = PublicHelp.normalize(text);
        if ((compact.contains("예약") || compact.contains("자리잡아") || compact.contains("자리를잡아"))
                && STOP_REQUEST.matcher(compact).find()) {
            return () -> TurnResult.note("이번 요청으로 예약을 신청하지 않았어요.").forMember();
        }
        var prior = turn.searchContext();
        if (AssistantGuidance.delegatedBooking(turn)) {
            if (PublicHelp.normalize(text).matches("(?:아놔|아니|그럼)?(?:너가|네가|니가|직접)(?:알아서)?해줘")) {
                return () -> TurnResult.note(RECOMMENDED_PARTY_PROMPT).withSearchContext(prior);
            }
            if (PARTY_REPLY.matcher(text).matches() && !text.matches(".*(?:면|[?？]).*")) {
                var party = LocalAiBookingTerms.parse(text, today);
                if (party.issue() != null) return () -> TurnResult.note(party.issue()).withSearchContext(prior);
                if (party.guests() != null) return () -> checked(lookup, LocalAiAvailability.availabilityArgs(
                        "@selected", prior.date(), party.guests(), prior.fromTime(), true), prior.fromTime(), false);
            }
        }
        var followUp = continueBooking(turn, text, today, resolve, lookup);
        if (followUp != null) return followUp;
        if (prior != null && prior.storePublicId() != null && prior.date() != null && prior.guests() != null
                && prior.fromTime() != null && prior.fromTime().equals(prior.untilTime())
                && turn.previous() != null && PERIOD_PROMPT.equals(turn.previous().answer())
                && text.matches("(?:오전|오후)(?:요|이요|에|로)?[?？!.]*")) {
            var base = LocalTime.parse(prior.fromTime());
            String exact = base.withHour(hourForPeriod(base.getHour(), text.substring(0, 2))).format(TIME);
            return () -> checked(lookup, arguments(prior, exact), exact, false);
        }
        var create = CREATE.matcher(text);
        var available = AVAILABLE.matcher(text);
        boolean creating = create.find();
        boolean asking = !creating && available.find();
        if (creating && GUARDED.matcher(text).find() || text.matches(".*예약(?:을)?\\h*하지\\h*(?:마|말아).*")) {
            return () -> TurnResult.note("바로 예약하지 않았어요. 조건을 확인한 뒤 원하는 날짜와 시각을 알려주세요.").forMember();
        }
        String body = creating ? text.substring(0, create.start()) : asking ? text.substring(0, available.start()) : text;
        body = body.strip().replaceFirst("[?？!.]+$", "");
        boolean party = PARTY_REPLY.matcher(body).matches() && LocalAiAvailability.hasAvailabilitySelection(turn);
        if (!creating && !asking && !party && turn.previous() == null && LocalAiSearchContext.ordinal(body) < 0) return null;
        var timed = !creating ? LocalAiAvailability.timedLookup(turn.question()) : null;
        if (timed != null && LocalAiSearchContext.ordinal(timed.store()) < 0) return null;
        var terms = LocalAiBookingTerms.parse(body, today);
        if (terms.issue() != null) return creating || party ? () -> TurnResult.note(terms.issue()) : null;
        int ordinal = LocalAiSearchContext.ordinal(terms.store());
        if (!creating && prior != null && OfflineLookup.WITHOUT_DEPOSIT.equals(prior.keyword())
                && terms.store().isBlank() && terms.date() != null && terms.guests() != null
                && terms.time() == null && turn.previous() != null
                && (OfflineLookup.withoutDeposit(turn.previous().question()) != null || LocalAiStoreQuestions.refine(turn.previous().question()))) {
            if (prior.storePublicId() == null) return () -> TurnResult.note(
                    "빈자리를 확인할 가게도 알려주세요. “첫 번째 가게 내일 2명”처럼 말씀하시면 돼요.");
            return () -> lookup.apply(LocalAiAvailability.availabilityArgs("@selected", terms.date(), terms.guests(), false));
        }
        if (!creating && !asking && !party && ordinal < 0) return null;
        boolean reference = terms.store().matches("(?:거기|그곳|여기|(?:이|그)\\h*가게)?(?:에서|에)?");
        if (ordinal < 0 && !party && terms.date() == null && terms.time() == null && terms.guests() == null
                && (!creating || !reference)) return null;
        String selected = ordinal >= 0 ? LocalAiSearchContext.previousStore(turn.previous(), ordinal) : reference ? "@selected" : null;
        if (ordinal >= 0 && (prior == null || selected == null)) {
            return () -> TurnResult.note("직전 가게 목록에서 번호를 확인할 수 없어요. 가게 이름을 알려주세요.");
        }
        if (reference && !LocalAiAvailability.hasAvailabilitySelection(turn)) {
            return creating ? () -> TurnResult.note("예약할 가게와 날짜, 인원을 알려주세요.") : null;
        }
        if (selected == null && (terms.store().startsWith("@") || !creating && terms.date() == null)) return null;
        boolean reuse = selected != null;
        String date = reuse && terms.date() == null ? prior.date() : terms.date();
        Integer guests = reuse && terms.guests() == null ? prior.guests() : terms.guests();
        String time = creating && reuse && terms.time() == null && prior.fromTime() != null && prior.fromTime().equals(prior.untilTime())
                && turn.previous().availabilityLookup() ? prior.fromTime() : terms.time();
        if (creating && date != null && time != null && guests == null) {
            var pending = new LocalAiSearchContext("@selected".equals(selected) ? prior.storePublicId() : selected,
                    reuse ? null : terms.store(), null, date, null, time, terms.needsPeriod() ? null : time);
            return () -> TurnResult.note(PARTY_PROMPT).withSearchContext(pending);
        }
        return () -> {
            String key = reuse ? selected : resolveName(terms.store(), resolve);
            if (key == null) return TurnResult.note("가게를 찾지 못했어요. 정확한 가게 이름을 알려주세요.");
            var args = LocalAiAvailability.availabilityArgs(key, date, guests, time, reuse);
            return creating && date != null && time != null && guests != null
                    ? checked(lookup, args, time, terms.needsPeriod()) : lookup.apply(args);
        };
    }

    // 이름 일부일 수도 있는 조사는 원문과 정확히 일치하는 가게가 없을 때만 떼요.
    private static String resolveName(String name, Function<String, String> resolve) {
        String key = resolve.apply(name);
        String stem = name.replaceFirst("(?:에서|으로|에|로)$", "").strip();
        return key != null || stem.equals(name) || stem.isBlank() ? key : resolve.apply(stem);
    }

    private static Supplier<TurnResult> continueBooking(Turn turn, String text, LocalDate today,
            Function<String, String> resolve, Function<Map<String, Object>, TurnResult> lookup) {
        var prior = turn.searchContext();
        String answer = turn.previous() == null ? "" : turn.previous().answer();
        boolean pending = (PARTY_PROMPT.equals(answer) || RECOMMENDED_PARTY_PROMPT.equals(answer) || HALF_PROMPT.equals(answer)) && prior != null
                && prior.date() != null && prior.fromTime() != null && (prior.storePublicId() != null || prior.keyword() != null);
        if (GUARDED.matcher(text).find() || text.matches(".*(?:예약|취소|수정|삭제|변경|문의|결제|웨이팅|말아|하지마).*")) return null;
        // 단순 가능 여부 질문과 가게 이름부터 말한 조회는 기존 조회 경로로 보내요.
        if (!pending && !text.matches("[0-9]{1,2}\\h*(?:명|인)\\h+.+(?:으로|로)[.!]?")) return null;
        var terms = LocalAiBookingTerms.parse(text.replaceFirst("[?？!.]+$", ""), today);
        if (terms.issue() != null) return pending ? () -> TurnResult.note(terms.issue()).withSearchContext(prior) : null;
        String store = terms.store();
        if (!pending && (terms.date() == null || terms.time() == null || terms.guests() == null
                || store.isBlank() || LocalAiSearchContext.ordinal(store) >= 0)) return null;
        if (store.startsWith("@")) return null;
        String date = terms.date() == null ? prior.date() : terms.date();
        Integer guests = terms.guests() == null ? prior.guests() : terms.guests();
        if (pending && store.matches("밭|밤|방") && terms.time() != null && terms.time().endsWith(":00")
                && prior.fromTime().equals(terms.time().substring(0, 3) + "30")) {
            var saved = new LocalAiSearchContext(prior.storePublicId(), prior.keyword(), null, date, guests,
                    prior.fromTime(), prior.untilTime());
            return () -> TurnResult.note(HALF_PROMPT).withSearchContext(saved);
        }
        String time = terms.time() == null ? prior.fromTime() : terms.time();
        boolean ambiguous = terms.time() == null ? prior.untilTime() == null : terms.needsPeriod();
        if (pending && store.matches("(?:오전|오후)(?:요|이요)?") && guests != null && terms.time() == null) {
            var base = LocalTime.parse(time);
            time = base.withHour(hourForPeriod(base.getHour(), store.substring(0, 2))).format(TIME);
            ambiguous = false;
            store = "";
        }
        if (guests == null || store.isBlank() && terms.guests() == null && terms.time() == null && ambiguous) return null;
        if (pending && !store.isBlank() && (terms.date() == null || terms.time() == null)) return null;
        String name = store.isBlank() ? prior.keyword() : store;
        String selected = store.isBlank() ? prior.storePublicId() : null;
        String exactTime = time;
        boolean needsPeriod = ambiguous;
        return () -> {
            String key = selected == null ? resolveName(name, resolve) : selected;
            if (key == null) return TurnResult.note("가게를 찾지 못했어요. 정확한 가게 이름을 알려주세요.");
            var args = LocalAiAvailability.availabilityArgs(key, date, guests, exactTime, false);
            if (pending) return checked(lookup, args, exactTime, needsPeriod);
            if (needsPeriod) {
                var clock = LocalTime.parse(exactTime);
                args.put("fromTime", clock.withHour(clock.getHour() % 12).format(TIME));
                args.put("untilTime", clock.withHour(clock.getHour() % 12 + 12).format(TIME));
            }
            return lookup.apply(args);
        };
    }

    private static TurnResult checked(Function<Map<String, Object>, TurnResult> lookup, Map<String, Object> args,
                                      String time, boolean needsPeriod) {
        if (!needsPeriod) {
            var result = lookup.apply(args);
            return prepare(result, result.searchContext(), time);
        }
        // 한 번 조회한 결과로 오전·오후 후보를 검토하고, 목록이 잘렸거나 모호하면 다시 물어요.
        var clock = LocalTime.parse(time);
        String am = clock.withHour(clock.getHour() % 12).format(TIME);
        String pm = clock.withHour(clock.getHour() % 12 + 12).format(TIME);
        args.put("fromTime", am);
        args.put("untilTime", pm);
        var result = lookup.apply(args);
        var context = result.searchContext();
        if (context == null || context.storePublicId() == null || result.stores().size() != 1) return result;
        var slot = result.stores().getFirst().availability();
        if (slot == null || slot.dayBooking() || !slot.available()) return result;
        boolean morning = slot.times().contains(am);
        boolean afternoon = slot.times().contains(pm);
        boolean ambiguous = morning == afternoon || slot.totalTimes() > slot.times().size();
        String exact = ambiguous || morning ? am : pm;
        var narrowed = new LocalAiSearchContext(context.storePublicId(), context.keyword(), context.region(),
                context.date(), context.guests(), exact, exact);
        return ambiguous ? TurnResult.note(PERIOD_PROMPT).withSearchContext(narrowed) : prepare(result, narrowed, exact);
    }

    static RequestedTime requestedTime(String question) {
        var match = REQUEST.matcher(LocalAiBookingTerms.normalized(question));
        return match.matches() ? new RequestedTime(timeOf(match)) : null;
    }

    static ReservationAction manage(String question) {
        String text = LocalAiBookingTerms.normalized(question);
        var match = MANAGE.matcher(text);
        if (!match.matches() || GUARDED.matcher(text).find()
                || match.group("ending") == null && (text.contains("?") || text.contains("？"))) return null;
        String store = match.group("store");
        if (store != null && (store.contains("예약") || store.matches(".*[0-9]+\\h*(?:명|인|번|시).*")
                || store.matches("(?:친구|다른 사람|타인|남)(?:의)?"))) return null;
        boolean cancel = "취소".equals(match.group("verb"));
        String hour = match.group("hour");
        String count = match.group("guests");
        if (count == null) count = match.group("firstGuests");
        if (cancel && (hour != null || count != null)) return null;
        Integer guests = count == null ? null : Integer.valueOf(count);
        if (guests != null && (guests < 1 || guests > 20)) return null;
        String time = hour == null || (match.group("period") == null && match.group("colonMinute") == null && Integer.parseInt(hour) <= 12)
                ? null : timeOf(match);
        if (hour != null && time == null) return null;
        return new ReservationAction(cancel ? "CANCEL" : "UPDATE", store, time, guests,
                Instant.now().plus(DRAFT_LIFETIME).toEpochMilli());
    }

    static NamedRequest namedRequest(String question, LocalDate today) {
        String text = LocalAiBookingTerms.normalized(question);
        var match = CREATE.matcher(text);
        if (!match.find() || GUARDED.matcher(text).find()) return null;
        var terms = LocalAiBookingTerms.parse(text.substring(0, match.start()), today);
        return terms.store().isBlank() || terms.date() == null || terms.time() == null ? null
                : new NamedRequest(terms.store(), terms.date(), terms.time(), terms.guests());
    }

    static String timeOf(Matcher match) {
        String period = match.group("period");
        String minuteText = match.group("colonMinute") == null ? match.group("spokenMinute") : match.group("colonMinute");
        int hour = Integer.parseInt(match.group("hour"));
        int minute = match.group("half") != null ? 30 : minuteText == null ? 0 : Integer.parseInt(minuteText);
        if (minute > 59 || hour > 23 || period != null && (hour < 1 || hour > 12)) return null;
        if (period != null) hour = hourForPeriod(hour, period);
        return LocalTime.of(hour, minute).format(TIME);
    }

    static int hourForPeriod(int hour, String period) {
        return hour % 12 + ("오후".equals(period) ? 12 : 0);
    }

    static Map<String, Object> arguments(LocalAiSearchContext context, String time) {
        return LocalAiAvailability.availabilityArgs("@selected", context.date(), context.guests(), time, true);
    }

    static TurnResult prepare(TurnResult result, LocalAiSearchContext context, String time) {
        if (context == null || context.storePublicId() == null || result.stores().size() != 1) return result;
        var store = result.stores().getFirst();
        var slot = store.availability();
        if (!context.storePublicId().equals(store.publicId()) || slot == null || slot.dayBooking()
                || !slot.date().equals(context.date()) || context.guests() == null || slot.guests() != context.guests()
                || !slot.available() || !slot.times().contains(time)) return result.withSearchContext(context);
        var draft = new BookingDraft(store.publicId(), slot.date(), time, slot.guests(),
                Instant.now().plus(DRAFT_LIFETIME).toEpochMilli());
        return result.withSearchContext(context).withBookingDraft(draft)
                .withMessage("%s · %s %s · %d명\n예약 조건을 확인한 뒤 신청할까요?"
                        .formatted(store.name(), slot.date(), time, slot.guests()));
    }
}

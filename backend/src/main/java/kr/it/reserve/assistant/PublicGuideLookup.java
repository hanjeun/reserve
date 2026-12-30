package kr.it.reserve.assistant;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;

/** 모델을 쓰지 않는 대화도 공개 이용안내에서 한 문단이 분명할 때만 인용해요. */
final class PublicGuideLookup {
    private static final Set<String> NAVIGATION = Set.of("어디", "곳", "관련", "방법", "화면", "메뉴", "탭", "버튼", "목록",
            "확인", "설정", "표시", "내용", "경우", "방식", "이용", "사용", "가능", "때", "앱", "모바일", "pc");

    private static Predicate<String> includes(String expression) {
        return Pattern.compile(expression).asPredicate();
    }

    record Topic(String id, Predicate<String> subject, Predicate<String> detail, String evidence, Set<String> aliases) {
        Topic(String id, String subject, String detail, String evidence, String aliases) {
            this(id, includes(subject), includes(detail), evidence, aliases);
        }

        Topic(String id, Predicate<String> subject, Predicate<String> detail, String evidence, String aliases) {
            this(id, subject, detail, evidence, Set.of(aliases.split(" ")));
        }

        boolean matches(String text) {
            return subject.test(text) && detail.test(text);
        }

        boolean supports(String question, String title, String paragraph) {
            if (!paragraph.contains(evidence)) return false;
            // 주제만 같은 다른 요청을 인용하지 않도록 질문의 명사도 원문과 대조해요.
            String source = PublicHelp.normalize(title + " " + paragraph);
            String query = question.replace("큐알", "QR").replace("큐아르", "QR");
            return PublicHelp.nouns(query, query.length()).stream()
                    .allMatch(word -> source.contains(word) || aliases.contains(word) || NAVIGATION.contains(word));
        }
    }

    private static final Pattern QR_ALTERNATIVE = Pattern.compile(
            "[?？]\\s*(?:아니면\\s*)?(?:제가|내가|손님이|직원이)\\s*(?:찍|스캔하|보여주)(?:는\\s*거(?:예요|에요|야|죠)|나요|어요|습니까)[?？.]*$");
    private static final Pattern OTHER_REQUEST = Pattern.compile(
            "지워줘|삭제해|조회해|열어줘|읽어줘|뽑아|보여줘(?!야)|알려주고|확인해줘|해달라|처리해|바꿔줘|그다음|아그리고|"
            + "아이디|비밀번호는|번호|연락처|정산|명단|주문|환불|위약|수수료|입금|복구|복원|재발급|타인|다른사람|"
            + "내가낸|제계정|진행상황|비용|얼마|몇(?:분|번|명|초)|기간|만료|유효|횟수|제한시간|직접해|혜택|수정해|재사용|재예약|날씨|주식");
    private static final String WHERE = "어디|어딨|어딧|어느|보는|확인하|안보|보이지않|못찾|탭|메뉴|화면|목록";
    private static final List<Topic> TOPICS = List.of(
            new Topic("common.ai.2", includes("도우미|ai대화|새대화|이번질문만|이번에(?:물어|질문)"),
                    includes("이전|저번|어제|이어|다시열|기억|지난|이번질문만|대화내용삭제(?:를)?(?:누르|하면)")
                            .or(QuestionText.ordered("조건", "보내")), "이번 질문만", "얘기 말 기억 답 이야기 채팅 창 대화창 어제 저번"),
            new Topic("common.account.3", "로그인(?:방법|수단|방식)|소셜(?:계정|로그인)|이메일로그인",
                    "연결|추가|붙이|바꾸|유지|그대로|로그인및보안|하나는|남겨|남기", "로그인 및 보안", "수단 비번 추가 기존 기록 동안 페지"),
            new Topic("user.history.1", includes("웨이팅|줄서기|대기접수").or(QuestionText.ordered("가게", "문의")),
                    includes(WHERE).or(QuestionText.ordered("답장", "보러|찾아|다시|이어")), "웨이팅 탭", "줄 서기 사이 대기 접수 답장 페이지"),
            new Topic("common.account.4", "로그인", "qr", "QR 로그인", "큐알 코드 폰 피시 컴퓨터 노트북 기기 핸드폰"),
            new Topic("user.qr.1", "예약|체크인", "qr", "방문 체크인", "댄 매장 가게 코드 스캔 휴대 폰"),
            new Topic("user.qr.2", "현장|웨이팅|줄서기|입구|입장", "qr", "현장 접수", "입구 매장 가게 줄 서기 등록 코드 현장"),
            new Topic("user.reservation.4", "결제|미납|돈안내|돈안냈",
                    "제한없|나중(?:에)?결제|자동취소|예약금(?:이|은|도)?(?:없|무료)|무료예약금", "미결제", "기한 돈 집 창 끝 매장 무료 카드 시간 미납"),
            new Topic("common.search.1", "지역(?:을|이|선택|설정|필터)", "기억|유지|초기화|새로고침|그대로", "지역 선택", "고침 필터 초기화 설정"),
            new Topic("common.search.2", "최근검색|검색기록|(?:그)?전(?:에)?검색",
                    "삭제|지우|지워|사라|로그아웃|계정전환|다른계정", "최근 검색", "기록 전 단어"),
            new Topic("business.draft.1", includes("가게|매장|공간"),
                    QuestionText.ordered("임시저장", "어디|다시|기기|브라우저|유지|남아")
                            .or(QuestionText.ordered("초안", "다시열")), "임시저장", "매장 기기 다음 컴퓨터 노트북 휴대 폰 전")
    );

    private PublicGuideLookup() {}

    static Optional<Topic> find(String question) {
        if (question.length() > 160) return Optional.empty();
        String text = PublicHelp.normalize(question).replace("큐알", "qr").replace("큐아르", "qr");
        // 같은 QR을 누가 스캔하는지 두 선택지로 묻는 경우만 한 질문으로 봐요.
        String single = text.contains("qr") ? QR_ALTERNATIVE.matcher(question).replaceFirst("") : question;
        if (!PublicFaqQuery.guideQuestion(single)) return Optional.empty();
        // 피드와 소식은 가게 등록 초안과 저장되는 곳이 달라요.
        if (text.contains("피드") || text.contains("소식")) return Optional.empty();
        if (OTHER_REQUEST.matcher(text).find()) return Optional.empty();
        // 위치를 물은 QR은 내역 탭 위치보다 구체적이에요. 서로 다른 QR을 함께 물으면 추정하지 않아요.
        var matches = TOPICS.stream().filter(topic -> topic.matches(text))
                .filter(topic -> !text.contains("qr") || topic.id().startsWith("user.qr.") || topic.id().equals("common.account.4"))
                .limit(2).toList();
        return matches.size() == 1 ? Optional.of(matches.getFirst()) : Optional.empty();
    }
}

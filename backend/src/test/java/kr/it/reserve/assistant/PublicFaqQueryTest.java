package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.assistant.LocalAiAssistantController.PreviousTurn;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

class PublicFaqQueryTest {
    private static final PublicHelp HELP = new PublicHelp(new ObjectMapper());
    private static final LocalFaqTool TOOL = new LocalFaqTool(HELP, ignored -> {
        throw new AssertionError("Unexpected FAQ retrieval");
    });

    @ParameterizedTest
    @ValueSource(strings = {
            "제 매장에서 지난달 예약금 받은 건만 목록으로 보여 주세요",
            "우리 사업장의 이번 주 예약금 정산 내역은?",
            "웨이팅 신청은 바로 확정되나요?",
            "예약이 승인되기 전에 대기 순번을 먼저 살 수 있나요?",
            "예약 승인 직후 대기번호를 바꿀 수 있어요?",
            "사업자 인증은 누가 승인하고 언제 예약이 확정되는지 알려줘",
            "사장님은 누구의 승인을 받아야 매장을 등록하는지랑 제 인증 심사 결과도 조회해줘",
            "점주 등록은 누가 승인하고 비용은 얼마인가요?",
            "점주가 가게 등록할 때 누가 승인하고 후기 작성법은 어떻게 돼요?",
            "사장님이 가게 등록할 때 누가 승인하고 제 신청 결과도 보여 주나요?",
            "사업자 인증은 누가 승인하는지랑 제 신청 결과도 보여줘",
            "공연 티켓 예매하면 자동 승인이 되나요?",
            "예약 취소 시 벌점 기준은 뭔가요?",
            "저희 가게는 사업자 인증이 지금 어디까지 진행됐죠?",
            "점주 심사 결과를 불러 줄래요?",
            "예약받았으면 하는 가게를 운영진에게 추천하고 제 주문 내역도 봐주세요",
            "매장에서 예약을 받았는데 입점 추천도 할 수 있나요?",
            "손님으로 입점 제안하는 거 말고요. 제가 차린 가게에서 예약받기 전에 제 심사 결과를 보여 주세요",
            "내가 찜한 곳이랑 내가 쓴 후기를 한꺼번에 불러 줄래요?",
            "지난번에 남긴 리뷰 목록을 보고 싶어요",
            "리뷰에 가게에서 답글 달면 알림도 오나요?",
            "제가 쓴 후기 말고 예약 방법 알려줘",
            "예약금 둘이 나눠서 각자 결제할 수 있나요?",
            "보증금은 카드로 분할 납부가 가능한가요?",
            "리뷰 알림 말고 가게 등록 방법",
            "예약 신청하면 자동 승인이에요? 어제 신청한 건은요?",
            "내 예약 신청 후 확정됐는지 어디서 보나요?",
            "사업자 인증을 마쳤는데 새 가게는 어디서 등록하나요? 매출도 보여 주세요"
    })
    void privateMixedAndUnpublishedQuestionsAreDiscardedBeforeSearch(String text) {
        String question = "리저브 FAQ " + text;
        var query = PublicFaqQuery.parse(question, HELP).orElseThrow();
        assertThat(query.searchable()).isFalse();
        assertThat(query.text()).isEmpty();
        assertThat(query.expected(HELP)).isEmpty();
        assertThat(TOOL.find(query)).isEmpty();
        assertThat(PublicFaqQuery.modelHistory(new PreviousTurn(question, HELP.articles().getFirst().a()), HELP)).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "점주가 가게 등록할 때 누구의 승인이 필요한가요?",
            "손님으로 입점 제안하는 거 말고요. 제가 차린 가게에서 예약받으려면 뭐부터 해야 돼요?",
            "사업자 인증 신청은 누가 승인하나요?",
            "사업자 인증은 끝났고요, 제가 운영할 매장은 이제 어느 메뉴에 올려요?",
            "사업자 인증을 마쳤는데 새 가게는 어떤 화면에서 등록하나요?"
    })
    void approvedOwnerAskingWhereToRegisterUsesOnlyThePublishedTitle(String text) {
        assertTitleOnly(text, "store-registration");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "예약 접수만 된 건지 확정까지 된 건지 확인하는 메뉴가 있나요?",
            "예약 한 번 넣으면 자동 승인이에요? 가게마다 달라요?",
            "예약 신청을 하면 자동으로 승인되나요? 아니면 매장별로 다른가요?",
            "예약 신청 넣고 나서 진짜 확정인 건 어디 들어가 보면 알아요?",
            "예약 접수를 한 뒤 승인 여부는 어느 화면에서 보나요?"
    })
    void approvalPolicyAndConfirmationScreenUseOnlyThePublishedTitle(String text) {
        assertTitleOnly(text, "confirmation");
    }

    @ParameterizedTest
    @ValueSource(strings = {"내 예약 취소해줘", "내 예약 신청 전에 뭘 확인해요?", "예약금 낼 곳 알려줘. 먼저 확인해줘", "리뷰를 어디에 쓸지 모르겠어. 대신 작성해줘", "오늘 예약 상태가 어디까지 됐니?",
            "결제 수단은 어디서 보지? 예약 취소도 해줘", "사업자 인증에 필요한 서류는 어디에 내요?",
            "리뷰 작성하면 포인트가 얼마나 쌓이나요?", "내 예약 내역은 어떻게 내려받아요?", "환불 계좌는 help@example.test 로 알려줘"})
    void personalActionsAndUnpublishedDetailsStayOutsideNaturalGuidance(String question) {
        assertThat(PublicFaqQuery.procedure(question, HELP)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "여기서 예약받았으면 하는 가게가 하나 있는데 손님 입장에서 운영진한테 추천할 통로가 있나요?",
            "예약을 받았으면 좋을 매장을 운영진에게 추천할 수 있나요?"
    })
    void sendsOnlyThePublishedTitleWhenAVisitorSuggestsAStore(String text) {
        assertTitleOnly(text, "missing-store");
    }

    private static void assertTitleOnly(String text, String id) {
        String question = "리저브 FAQ " + text;
        var article = HELP.articles().stream().filter(item -> item.id().equals(id)).findFirst().orElseThrow();
        var query = PublicFaqQuery.parse(question, HELP).orElseThrow();
        assertThat(query.text()).isEqualTo(article.q());
        assertThat(query.direct()).isEqualTo(article);
        assertThat(TOOL.find(query)).contains(article);
        assertThat(PublicFaqQuery.modelHistory(new PreviousTurn(question, article.a()), HELP))
                .isEqualTo(new PreviousTurn(article.q(), article.a()));
    }
}

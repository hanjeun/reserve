package kr.it.reserve.assistant;

import kr.it.reserve.member.entity.Member;
import kr.it.reserve.waiting.dto.MyWaitingResponse;
import kr.it.reserve.waiting.dto.WaitingEntryResponse;
import kr.it.reserve.waiting.entity.WaitingStatus;
import kr.it.reserve.waiting.error.WaitingException;
import kr.it.reserve.waiting.service.CustomerWaitingService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class LocalAiWaitingTest {
    private final Member member = Member.builder().id(7L).build();
    private final CustomerWaitingService waiting = mock(CustomerWaitingService.class);

    @ParameterizedTest
    @ValueSource(strings = {"내 웨이팅", "제 대기 순서를 알려주세요", "내 대기 순서가 어떻게 돼?", "제가 접수한 웨이팅 보여줘",
            "나 몇 번째야?", "나 지금 몇 번이야?", "지금 저는 몇 번째인가요?", "내 웨이팅이 몇 번째인지 알려줘", "내 앞에 몇 팀 남았어?",
            "내 대기번호 몇 번이야?", "제 웨이팅 호출됐나요?", "내 웨이팅 몇 팀 남았어?", "혹시 내 웨이팅 현황 좀 알려줘"})
    void recognizesExplicitPersonalReads(String question) {
        assertThat(LocalAiWaiting.isPersonalQuestion(question)).isTrue();
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"내일 웨이팅 있나요?", "이 가게 대기 몇 팀이야?", "내 가게 웨이팅", "친구 웨이팅 보여줘",
            "내 웨이팅 취소해줘", "내 웨이팅 확인하고 취소해", "내 웨이팅 등록해줘", "내 웨이팅 QR 보여줘", "내 대기 순서 확인하는 방법",
            "나 몇 번째로 가입했어?"})
    void leavesPublicQueriesHelpAndWritesToTheirOwnFlows(String question) {
        assertThat(LocalAiWaiting.isPersonalQuestion(question)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"내 웨이팅 취소해줘", "웨이팅 걸어 주세요", "대기 등록해줘"})
    void guidesWithoutWritingOrReturningPersonalEntries(String question) {
        var result = LocalAiWaiting.actionGuide(question);
        assertThat(result.privateData()).isTrue();
        assertThat(result.reservationAction()).isNull();
        assertThat(result.bookingDraft()).isNull();
        assertThat(result.stores()).isEmpty();
        verifyNoInteractions(waiting);
    }

    @Test
    void returnsOnlyActiveStatusStoreAndTeamsAheadForTheCurrentMember() {
        var called = row("첫 가게", WaitingStatus.CALLED, 0);
        var queued = row("다음\n가게", WaitingStatus.WAITING, 2);
        when(waiting.mine(member, 0, 5, "", "CALLED", "recent")).thenReturn(new PageImpl<>(List.of(called)));
        when(waiting.mine(member, 0, 4, "", "WAITING", "recent")).thenReturn(new PageImpl<>(List.of(queued)));

        var answer = LocalAiWaiting.mine(waiting, member);

        assertThat(answer.privateData()).isTrue();
        assertThat(answer.message()).startsWith("첫 가게 · 호출됐어요.\n다음 가게 · 대기 중 · 앞에 2팀이 있어요.")
                .doesNotContain("손님 이름", "76321", "store-token", "image-token", "입장 완료");
        assertThat(answer.stores()).isEmpty();
        assertThat(answer.reservations()).isEmpty();
        assertThat(answer.searchContext()).isNull();
    }

    @Test
    void capsReadsAndDoesNotLoadWaitingOrFinishedEntriesWhenFiveHaveBeenCalled() {
        var called = IntStream.rangeClosed(1, 5).mapToObj(i -> row("가게 " + i, WaitingStatus.CALLED, 0)).toList();
        when(waiting.mine(member, 0, 5, "", "CALLED", "recent")).thenReturn(new PageImpl<>(called));

        var answer = LocalAiWaiting.mine(waiting, member);

        assertThat(answer.message()).contains("최대 5건", "가게 5 · 호출됐어요.");
        verify(waiting).mine(member, 0, 5, "", "CALLED", "recent");
        verifyNoMoreInteractions(waiting);
    }

    @Test
    void emptyActiveQueueStaysPrivateAndAccessErrorsAreNotReportedAsEmpty() {
        when(waiting.mine(member, 0, 5, "", "CALLED", "recent")).thenReturn(Page.empty());
        when(waiting.mine(member, 0, 5, "", "WAITING", "recent")).thenReturn(Page.empty());

        var answer = LocalAiWaiting.mine(waiting, member);
        assertThat(answer.privateData()).isTrue();
        assertThat(answer.message()).contains("웨이팅이 없어요.");

        var denied = new WaitingException("로그인 상태를 확인해주세요.", HttpStatus.FORBIDDEN);
        when(waiting.mine(member, 0, 5, "", "CALLED", "recent")).thenThrow(denied);
        assertThatThrownBy(() -> LocalAiWaiting.mine(waiting, member)).isSameAs(denied);
    }

    private static MyWaitingResponse row(String name, WaitingStatus status, long ahead) {
        var entry = new WaitingEntryResponse(76321L, 76321L, null, 76321, "손님 이름", 3, status, null, null, null);
        return new MyWaitingResponse(entry, name, "image-token", null, null, ahead, "store-token");
    }
}

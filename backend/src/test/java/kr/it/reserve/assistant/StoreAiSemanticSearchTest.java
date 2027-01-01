package kr.it.reserve.assistant;

import kr.it.reserve.chat.dto.ChatIntroResponse.ReplySource;
import kr.it.reserve.global.error.ChatException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.ai.embedding.EmbeddingModel;
import org.springframework.http.HttpStatus;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

class StoreAiSemanticSearchTest {
    private final EmbeddingModel embeddings = mock(EmbeddingModel.class);
    private final LocalAiTurnLimits limits = mock(LocalAiTurnLimits.class);
    private final StoreAiSemanticSearch search = new StoreAiSemanticSearch(embeddings, limits);
    private final ReplySource firstStore = new ReplySource("반려견 동반", "소형견만 입장할 수 있어요.", null);
    private final ReplySource secondStore = new ReplySource("반려견 동반", "반려견은 입장이 어려워요.", null);

    @BeforeEach
    void configureLimits() {
        when(limits.configured()).thenReturn(true);
        when(limits.acquire(anyLong(), any())).thenReturn(() -> { });
    }

    @Test
    void externalSearchRejectsCoordinatesBeforeAcquiringQuotaForAnyBatch() {
        String raw = "000000 0000000";
        var privateSource = new ReplySource(raw, "위치 안내", null);
        assertThat(search.find(8L, 31L, raw, List.of(firstStore))).isNull();
        assertThat(search.find(8L, 31L, "주차 가능해요?", List.of(firstStore, privateSource))).isNull();
        verifyNoInteractions(embeddings);
        verify(limits, never()).acquire(anyLong(), any());
        verify(limits, never()).reserveProvider(anyLong(), any());
    }

    @Test
    void onlyCurrentQuestionsAreEmbeddedAndCachedPerStore() {
        var firstQuestion = List.of("강아지와 방문", "반려견 동반");
        var nextQuestion = List.of("강아지랑 같이 가도 돼요?");
        when(embeddings.dimensions()).thenReturn(2);
        when(embeddings.embed(firstQuestion)).thenReturn(List.of(new float[]{1, 0}, new float[]{1, 0}));
        when(embeddings.embed(nextQuestion)).thenReturn(List.of(new float[]{1, 0}));

        assertThat(search.find(8L, 31L, firstQuestion.getFirst(), List.of(firstStore))).isEqualTo(firstStore);
        assertThat(search.find(8L, 31L, nextQuestion.getFirst(), List.of(firstStore))).isEqualTo(firstStore);
        var revised = new ReplySource(firstStore.question(), "소형견은 실외만 가능해요.", null);
        assertThat(search.find(9L, 31L, nextQuestion.getFirst(), List.of(revised))).isEqualTo(revised);
        assertThat(search.find(8L, 32L, firstQuestion.getFirst(), List.of(secondStore))).isEqualTo(secondStore);
        verify(embeddings, times(2)).embed(firstQuestion);
        verify(embeddings).embed(nextQuestion);
        verify(limits, times(3)).reserveProvider(eq(8L), any());
        verify(limits).acquire(eq(9L), any());
        verify(limits, never()).reserveProvider(eq(9L), any());
    }

    @Test
    void addingStoreEvidenceDoesNotSendTheSameQuestionAgainWithinItsCacheLifetime() {
        var parking = new ReplySource("주차 가능 여부", "인근 공영 주차장을 이용해주세요.", null);
        String query = "강아지와 같이 가요";
        var first = List.of(query, firstStore.question());
        when(embeddings.dimensions()).thenReturn(2);
        when(embeddings.embed(first)).thenReturn(List.of(new float[]{1, 0}, new float[]{1, 0}));
        when(embeddings.embed(List.of(parking.question()))).thenReturn(List.of(new float[]{0, 1}));

        assertThat(search.find(8L, 31L, query, List.of(firstStore))).isEqualTo(firstStore);
        assertThat(search.find(8L, 31L, query, List.of(firstStore, parking))).isEqualTo(firstStore);
        assertThat(search.find(8L, 31L, query, List.of(parking))).isNull();
        verify(embeddings).embed(first);
        verify(embeddings).embed(List.of(parking.question()));
        verify(limits, times(2)).reserveProvider(eq(8L), any());
    }

    @Test
    void eachLocalModelMustSupplyAUsableVectorBeforeScoring() {
        int size = LocalStoreEmbeddingWorker.MODEL_DIMENSIONS;
        when(embeddings.dimensions()).thenReturn(size * 2);
        for (int empty : List.of(0, size)) {
            var local = new StoreAiSemanticSearch(embeddings, null);
            var complete = new float[size * 2];
            complete[0] = complete[size] = 1;
            var partial = complete.clone();
            partial[empty] = 0;
            var input = List.of("반려견과 방문", firstStore.question());
            when(embeddings.embed(input)).thenReturn(List.of(complete, partial));
            assertThatThrownBy(() -> local.find(8L, 31L, input.getFirst(), List.of(firstStore)))
                    .isInstanceOfSatisfying(ChatException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        }
    }

    @Test
    void aTieOrProviderErrorCannotSelectAnAnswerAndErrorsPauseRequests() {
        var anotherTopic = new ReplySource("강아지 입장", "실외만 가능해요.", null);
        var topics = List.of(firstStore, anotherTopic);
        when(embeddings.dimensions()).thenReturn(2);
        when(embeddings.embed(List.of("강아지와 방문", "반려견 동반", "강아지 입장")))
                .thenReturn(List.of(new float[]{1, 0}, new float[]{1, 0}, new float[]{1, 0}));
        when(embeddings.embed(List.of("강아지랑 가요"))).thenThrow(new IllegalStateException("synthetic provider failure"));

        assertThat(search.find(8L, 31L, "강아지와 방문", topics)).isNull();
        for (int i = 0; i < 2; i++) {
            assertThatThrownBy(() -> search.find(8L, 31L, "강아지랑 가요", topics))
                    .isInstanceOfSatisfying(ChatException.class, error -> assertThat(error.getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
        }
        verify(embeddings).embed(List.of("강아지랑 가요"));
        verify(limits, times(2)).reserveProvider(eq(8L), any());
    }
}

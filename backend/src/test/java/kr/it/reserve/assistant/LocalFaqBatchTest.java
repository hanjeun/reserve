package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.batch.core.BatchStatus;
import org.springframework.batch.core.configuration.support.MapJobRegistry;
import org.springframework.batch.core.job.builder.JobBuilder;
import org.springframework.batch.core.job.parameters.JobParametersBuilder;
import org.springframework.batch.core.launch.support.TaskExecutorJobOperator;
import org.springframework.batch.core.repository.support.JdbcJobRepositoryFactoryBean;
import org.springframework.batch.core.step.builder.StepBuilder;
import org.springframework.batch.infrastructure.repeat.RepeatStatus;
import org.springframework.core.task.SyncTaskExecutor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;

import java.util.ArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/** 임시 H2에 공개 예문의 ID와 배치 메타데이터만 저장해요. 실행 중인 앱에는 배치가 등록되지 않아요. */
class LocalFaqBatchTest {
    @Test
    void resumesTheSameEditionAtTheFirstUncommittedExample() throws Exception {
        var versions = new PublicHelp(new ObjectMapper()).articles().stream()
                .flatMap(article -> Stream.concat(Stream.of(article.q()), article.searchQuestions().stream())
                        .distinct().map(text -> LocalPublicFaqVectors.version(article, text))).toList();
        var database = new EmbeddedDatabaseBuilder().generateUniqueName(true).setType(EmbeddedDatabaseType.H2)
                .addScript("classpath:org/springframework/batch/core/schema-h2.sql").build();
        try {
            var jdbc = new JdbcTemplate(database);
            jdbc.execute("CREATE TABLE faq_examples (seq INTEGER PRIMARY KEY, doc_id VARCHAR(36) UNIQUE NOT NULL)");
            var transactions = new DataSourceTransactionManager(database);
            var factory = new JdbcJobRepositoryFactoryBean();
            factory.setDataSource(database);
            factory.setTransactionManager(transactions);
            factory.afterPropertiesSet();
            var repository = factory.getObject();
            var interrupt = new AtomicBoolean(true);
            var attempts = new ArrayList<Integer>();
            var step = new StepBuilder("index-public-examples", repository).tasklet((contribution, chunk) -> {
                var state = contribution.getStepExecution().getExecutionContext();
                int next = state.getInt("next", 0);
                attempts.add(next);
                jdbc.update("INSERT INTO faq_examples (seq, doc_id) VALUES (?, ?)", next, versions.get(next));
                if (next == 2 && interrupt.getAndSet(false)) throw new IllegalStateException("Synthetic publication interrupted");
                state.putInt("next", next + 1);
                return next + 1 == versions.size() ? RepeatStatus.FINISHED : RepeatStatus.CONTINUABLE;
            }, transactions).build();
            var job = new JobBuilder("local-faq-index", repository).start(step).build();
            var registry = new MapJobRegistry();
            registry.register(job);
            var operator = new TaskExecutorJobOperator();
            operator.setJobRegistry(registry);
            operator.setJobRepository(repository);
            operator.setTaskExecutor(new SyncTaskExecutor());
            operator.afterPropertiesSet();
            var parameters = new JobParametersBuilder()
                    .addString("version", PublicFaqVectorIndex.documentId(String.join("\n", versions))).toJobParameters();
            var failed = operator.start(job, parameters);
            assertThat(failed.getStatus()).isEqualTo(BatchStatus.FAILED);
            assertThat(jdbc.queryForList("SELECT doc_id FROM faq_examples ORDER BY seq", String.class))
                    .containsExactlyElementsOf(versions.subList(0, 2));
            var recovered = operator.restart(failed);
            assertThat(recovered.getStatus()).isEqualTo(BatchStatus.COMPLETED);
            assertThat(recovered.getJobInstance().getId()).isEqualTo(failed.getJobInstance().getId());
            assertThat(attempts).startsWith(0, 1, 2, 2, 3).hasSize(versions.size() + 1);
            assertThat(jdbc.queryForList("SELECT doc_id FROM faq_examples ORDER BY seq", String.class))
                    .containsExactlyElementsOf(versions);
        } finally {
            database.shutdown();
        }
    }
}

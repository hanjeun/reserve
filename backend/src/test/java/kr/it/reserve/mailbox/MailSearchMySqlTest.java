package kr.it.reserve.mailbox;

import kr.it.reserve.inquiry.repository.InquiryRepository;
import kr.it.reserve.mailbox.repository.AdminSentMailRepository;
import kr.it.reserve.mailbox.service.MailSearch;
import kr.it.reserve.testsupport.IsolatedMySql;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.domain.Page;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.annotation.DirtiesContext;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

import java.util.Arrays;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
@DirtiesContext
@EnabledIfEnvironmentVariable(named = "RESERVE_TEST_MYSQL84", matches = "1")
@SpringBootTest(properties = {
        "reserve.scheduling.enabled=false", "reserve.redis.enabled=false",
        "spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
        "spring.jpa.properties.jakarta.persistence.schema-generation.database.action=create",
        "spring.jpa.properties.hibernate.hbm2ddl.halt_on_error=true", "spring.jpa.open-in-view=false"
})
class MailSearchMySqlTest {
    @Container
    @ServiceConnection
    static final MySQLContainer mysql = IsolatedMySql.create("reserve_search_test", true);

    @Autowired JdbcTemplate db;
    @Autowired InquiryRepository inbox;
    @Autowired AdminSentMailRepository sent;

    @Test
    void searchWithParallelReadersKeepsExactPagesAndSeparatesSources() throws Exception {
        assertThat(db.queryForObject("SELECT DATABASE()", String.class)).isEqualTo(mysql.getDatabaseName());
        assertThat(db.queryForObject("SELECT VERSION()", String.class)).startsWith("8.4.");
        new ResourceDatabasePopulator(new ClassPathResource("db/manual/admin-mail-list-indexes.sql"))
                .execute(db.getDataSource());
        // 동일 시각과 삭제 행이 섞인 본문 끝까지 검색하고 사용자에게는 요약만 반환한다.
        db.execute("""
                INSERT INTO inquiry (inquiry_id, category, status, guest_email, guest_name, title, content,
                        resend_email_id, created_at, deleted_at)
                WITH RECURSIVE seq AS (SELECT 0 AS n UNION ALL SELECT n+1 FROM seq WHERE n<99),
                ids AS (SELECT 1+a.n*100+b.n AS i FROM seq a CROSS JOIN seq b)
                SELECT i, 'ETC', 'PENDING', CONCAT(i, '@example.test'), 'sample',
                    IF(i=2, '예약 100%_!', CONCAT('title-',i)),
                    CONCAT(REPEAT('a',1024), IF(MOD(i,10)=1, '서울 예약', '')),
                    IF(MOD(i,5)=0, NULL, CONCAT('msg-',i)),
                    TIMESTAMPADD(SECOND, i DIV 50, '2026-01-01 00:00:00'),
                    IF(MOD(i,100)=1,'2026-01-02 00:00:00',NULL) FROM ids
                """);
        db.execute("""
                INSERT INTO admin_sent_mail (id, to_email, subject, body, sent_at, deleted_at)
                SELECT inquiry_id, guest_email, title, content, created_at, deleted_at FROM inquiry
                """);
        var first = MailSearch.summaryPage(0, 100);
        assertThat(first.getPageSize()).isEqualTo(20);
        var keyword = MailSearch.pattern("서울 예약");
        var incoming = inbox.sourceSummaries(true, keyword, first);
        assertThat(incoming.getTotalElements()).isEqualTo(900);
        assertThat(incoming.getContent()).hasSize(20).allSatisfy(row -> {
            assertThat(row.inboundEmail()).isTrue();
            assertThat(row.contentPreview()).hasSize(81).endsWith("…");
        });
        var next = inbox.sourceSummaries(true, keyword, MailSearch.summaryPage(1, 20));
        assertThat(next.getTotalElements()).isEqualTo(900);
        assertThat(next.getContent()).doesNotContainAnyElementsOf(incoming.getContent());
        assertThat(inbox.sourceSummaries(false, null, first).getTotalElements()).isEqualTo(2000);
        assertThat(inbox.sourceSummaries(false, keyword, first).getTotalElements()).isZero();
        assertThat(sent.searchAdminSummaries(MailSearch.pattern("100%_!"), first).getTotalElements()).isOne();
        assertThat(sent.searchAdminSummaries(keyword, MailSearch.summaryPage(45, 20)).getTotalElements()).isEqualTo(900);
        measure("inbox", 7900, () -> inbox.sourceSummaries(true, null, first));
        measure("inbox-match", 900, () -> inbox.sourceSummaries(true, keyword, first));
        measure("sent-match", 900, () -> sent.searchAdminSummaries(keyword, first));
        measure("no-match", 0, () -> inbox.sourceSummaries(true, MailSearch.pattern("없는 본문"), first));
    }

    private void measure(String query, long expected, Supplier<Page<?>> read) throws Exception {
        assertThat(read.get().getTotalElements()).isEqualTo(expected);
        try (var pool = Executors.newFixedThreadPool(4)) {
            var requests = IntStream.range(0, 20).mapToObj(i -> pool.submit(() -> {
                long start = System.nanoTime();
                var page = read.get();
                long millis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
                assertThat(page.getTotalElements()).isEqualTo(expected);
                assertThat(page.getContent()).hasSize((int) Math.min(expected, 20));
                return millis;
            })).toList();
            long[] samples = new long[requests.size()];
            for (int i = 0; i < samples.length; i++) samples[i] = requests.get(i).get(60, TimeUnit.SECONDS);
            Arrays.sort(samples);
            System.out.printf("Mail search %s rows=10000 readers=4 samples=20 p50=%dms p95=%dms%n",
                    query, samples[9], samples[18]);
        }
    }
}

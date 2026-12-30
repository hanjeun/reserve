package kr.it.reserve.mailbox.bulk;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import kr.it.reserve.testsupport.IsolatedMySql;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

import javax.sql.DataSource;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
@EnabledIfEnvironmentVariable(named = "RESERVE_TEST_MYSQL84", matches = "1")
class BulkMailMySqlTest extends BulkMailTest {
    @Container
    static final MySQLContainer mysql = IsolatedMySql.create("reserve_bulk_test", true);
    private HikariDataSource pool;

    @Override
    DataSource testDatabase() {
        HikariConfig config = new HikariConfig();
        config.setJdbcUrl(mysql.getJdbcUrl());
        config.setUsername(mysql.getUsername());
        config.setPassword(mysql.getPassword());
        config.setMaximumPoolSize(8);
        pool = new HikariDataSource(config);
        var isolated = new JdbcTemplate(pool);
        assertThat(isolated.queryForObject("SELECT DATABASE()", String.class)).isEqualTo("reserve_bulk_test");
        assertThat(isolated.queryForObject("SELECT VERSION()", String.class)).startsWith("8.4.");
        // 매 시험이 전용 컨테이너의 빈 스키마에서 실제 배포 DDL로 시작한다.
        isolated.execute("DROP TABLE IF EXISTS admin_mail_outbox, admin_mail_batch, marketing_consent_history, member");
        return pool;
    }

    @AfterEach
    void closePool() {
        if (pool != null) pool.close();
    }
}

package kr.it.reserve.mailbox.bulk;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import kr.it.reserve.testsupport.IsolatedMySql;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.parallel.Execution;
import org.junit.jupiter.api.parallel.ExecutionMode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

import javax.sql.DataSource;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
@EnabledIfEnvironmentVariable(named = "RESERVE_TEST_MYSQL84", matches = "1")
@Execution(ExecutionMode.SAME_THREAD)
class ConsentNoticeMySqlTest extends ConsentNoticeTest {
    private static final String DATABASE = "reserve_consent_notice_test";
    @Container
    static final MySQLContainer mysql = IsolatedMySql.create(DATABASE, true);
    private static HikariDataSource pool;

    @BeforeAll
    static void openPool() {
        var config = new HikariConfig();
        config.setJdbcUrl(mysql.getJdbcUrl());
        config.setUsername(mysql.getUsername());
        config.setPassword(mysql.getPassword());
        config.setMaximumPoolSize(8);
        pool = new HikariDataSource(config);
        var isolated = new JdbcTemplate(pool);
        IsolatedMySql.verifyVersion(isolated, "8.0.");
        assertThat(isolated.queryForObject("SELECT @@transaction_isolation", String.class)).isEqualTo("REPEATABLE-READ");
    }

    @Override
    DataSource testDatabase() {
        var isolated = new JdbcTemplate(pool);
        assertThat(isolated.queryForObject("SELECT DATABASE()", String.class)).isEqualTo(DATABASE);
        // 전용 컨테이너에서만 자식 테이블부터 비운 뒤 공통 시험의 수동 DDL을 다시 적용해요.
        isolated.execute("DROP TABLE IF EXISTS marketing_consent_notice");
        isolated.execute("DROP TABLE IF EXISTS marketing_consent_history, member");
        return pool;
    }

    @AfterAll
    static void closePool() {
        if (pool != null) pool.close();
    }
}

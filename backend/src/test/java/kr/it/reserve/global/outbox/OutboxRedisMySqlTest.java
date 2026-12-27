package kr.it.reserve.global.outbox;

import kr.it.reserve.testsupport.IsolatedMySql;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.annotation.Import;
import org.springframework.test.annotation.DirtiesContext;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.mysql.MySQLContainer;

import javax.sql.DataSource;
import java.sql.SQLException;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
@DirtiesContext
@EnabledIfEnvironmentVariable(named = "RESERVE_TEST_OUTBOX_MYSQL", matches = "1")
@EnabledIfEnvironmentVariable(named = "RESERVE_TEST_OUTBOX_REDIS", matches = "1")
@Import(OutboxRedisIntegrationTest.LocalTest.class)
@SpringBootTest(properties = {
        "reserve.scheduling.enabled=false", "reserve.redis.enabled=false",
        "spring.datasource.driver-class-name=com.mysql.cj.jdbc.Driver",
        "spring.jpa.properties.jakarta.persistence.schema-generation.database.action=create",
        "spring.jpa.properties.hibernate.hbm2ddl.halt_on_error=true", "spring.jpa.open-in-view=false"
})
class OutboxRedisMySqlTest extends OutboxRedisIntegrationTest {
    private static final boolean MYSQL_84 = "1".equals(System.getenv("RESERVE_TEST_MYSQL84"));

    @Container
    @ServiceConnection
    static final MySQLContainer mysql = IsolatedMySql.create("reserve_outbox_test", MYSQL_84);

    @BeforeEach
    void verifyIsolatedDatabase(@Autowired DataSource source) throws SQLException {
        try (var connection = source.getConnection()) {
            assertThat(connection.getMetaData().getDatabaseProductName()).isEqualTo("MySQL");
            assertThat(connection.getMetaData().getDatabaseProductVersion()).startsWith(MYSQL_84 ? "8.4." : "8.0.");
            assertThat(connection.getCatalog()).isEqualTo(mysql.getDatabaseName());
            assertThat(connection.getMetaData().getURL()).contains(":" + mysql.getMappedPort(3306) + "/");
            try (var query = connection.createStatement();
                 var rows = query.executeQuery("""
                         SELECT COUNT(*) FROM information_schema.tables
                         WHERE table_schema = DATABASE() AND engine = 'InnoDB'
                         AND table_name IN ('reservation_notification', 'file_deletion_task', 'oauth_unlink_task')
                         """)) {
                assertThat(rows.next()).isTrue();
                assertThat(rows.getInt(1)).isEqualTo(3);
            }
        }
    }

    @Override
    int batchSize() {
        return 48;
    }
}

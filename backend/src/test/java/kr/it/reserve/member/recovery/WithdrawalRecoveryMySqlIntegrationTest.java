package kr.it.reserve.member.recovery;

import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@EnabledIfEnvironmentVariable(named = "RESERVE_MYSQL_RECOVERY_TEST_URL", matches = ".+")
class WithdrawalRecoveryMySqlIntegrationTest extends WithdrawalRecoveryIntegrationTest {
    @DynamicPropertySource
    static void useDisposableMySql(DynamicPropertyRegistry properties) {
        String url = System.getenv("RESERVE_MYSQL_RECOVERY_TEST_URL");
        String user = System.getenv("RESERVE_MYSQL_AUTH_STATE_TEST_USER");
        if (url == null || !url.matches("jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/reserve_release_recovery_[0-9a-f]{8}(?:\\?.*)?")
                || user == null || !user.matches("reserve_auth_state_test[0-9a-f]{8}")) {
            throw new IllegalArgumentException("Withdrawal recovery tests require the dedicated loopback MySQL fixture");
        }
        properties.add("spring.datasource.url", () -> url);
        properties.add("spring.datasource.driver-class-name", () -> "com.mysql.cj.jdbc.Driver");
        properties.add("spring.datasource.username", () -> user);
        properties.add("spring.datasource.password", () -> System.getenv("RESERVE_MYSQL_AUTH_STATE_TEST_PASSWORD"));
        properties.add("spring.jpa.hibernate.ddl-auto", () -> "create-drop");
    }
}

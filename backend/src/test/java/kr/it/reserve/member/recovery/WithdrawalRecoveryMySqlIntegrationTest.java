package kr.it.reserve.member.recovery;

import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.util.regex.Pattern;

@DirtiesContext
@EnabledIfEnvironmentVariable(named = "RESERVE_MYSQL_RECOVERY_TEST_URL", matches = ".+")
class WithdrawalRecoveryMySqlIntegrationTest extends WithdrawalRecoveryIntegrationTest {
    private static final Pattern FIXTURE = Pattern.compile(
            "jdbc:mysql://127\\.0\\.0\\.1:[0-9]{1,5}/reserve_release_recovery_([0-9a-f]{8})"
                    + "(?:\\?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC)?");

    @DynamicPropertySource
    static void useIsolatedSchema(DynamicPropertyRegistry properties) {
        String url = System.getenv("RESERVE_MYSQL_RECOVERY_TEST_URL");
        String user = System.getenv("RESERVE_MYSQL_AUTH_STATE_TEST_USER");
        String password = System.getenv("RESERVE_MYSQL_AUTH_STATE_TEST_PASSWORD");
        var match = FIXTURE.matcher(url);
        // 스키마 생성은 같은 시험에서 발급한 계정과 복구 전용 DB 조합에서만 허용한다.
        if (!match.matches() || !("reserve_auth_state_test" + match.group(1)).equals(user)
                || password == null || password.isBlank()) {
            throw new IllegalArgumentException("Dedicated local recovery database required");
        }
        properties.add("spring.datasource.url", () -> url);
        properties.add("spring.datasource.driver-class-name", () -> "com.mysql.cj.jdbc.Driver");
        properties.add("spring.datasource.username", () -> user);
        properties.add("spring.datasource.password", () -> password);
        properties.add("spring.jpa.properties.jakarta.persistence.schema-generation.database.action", () -> "create");
        properties.add("spring.jpa.properties.hibernate.hbm2ddl.halt_on_error", () -> true);
    }
}

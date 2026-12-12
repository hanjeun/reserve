package kr.it.reserve.store;

import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@EnabledIfEnvironmentVariable(named = "RESERVE_MYSQL_STORE_TEST_ISOLATED", matches = "1")
class PersonalStoreRegistrationMySqlTest extends PersonalStoreRegistrationTest {
    @DynamicPropertySource
    static void isolatedDatabase(DynamicPropertyRegistry properties) {
        String url = System.getenv("RESERVE_MYSQL_STORE_TEST_URL");
        String user = System.getenv("RESERVE_MYSQL_STORE_TEST_USER");
        String password = System.getenv("RESERVE_MYSQL_STORE_TEST_PASSWORD");
        if (url == null || !url.matches("jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/reserve_release_store_[a-f0-9]{8}(?:\\?.*)?")
                || user == null || !user.matches("reserve_store_test[a-f0-9]{8}") || password == null || password.isBlank()) {
            throw new IllegalArgumentException("Store tests require the dedicated loopback MySQL fixture");
        }
        properties.add("spring.datasource.url", () -> url);
        properties.add("spring.datasource.driver-class-name", () -> "com.mysql.cj.jdbc.Driver");
        properties.add("spring.datasource.username", () -> user);
        properties.add("spring.datasource.password", () -> password);
        properties.add("spring.datasource.hikari.connection-init-sql", () -> "SET SESSION innodb_lock_wait_timeout = 10");
        properties.add("spring.jpa.hibernate.ddl-auto", () -> "create-drop");
    }
}

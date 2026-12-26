package kr.it.reserve.testsupport;

import com.github.dockerjava.api.model.ExposedPort;
import com.github.dockerjava.api.model.PortBinding;
import com.github.dockerjava.api.model.Ports;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.testcontainers.mysql.MySQLContainer;
import org.testcontainers.utility.DockerImageName;

import java.util.UUID;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/** 실제 접속 설정을 받지 않고 고정 이미지와 임시 포트만 사용한다. */
public final class IsolatedMySql {
    private static final String MYSQL_80 = "mysql@sha256:4af1f8815716546f5b12410f7621f37f93db8dd11a184706ef59111930b8c2ff";
    private static final String MYSQL_84 = "mysql@sha256:2eefa37102820b382a2655dd5f0d3c237dc9e7101881cf8606f0552b134676ac";

    private IsolatedMySql() {}

    public static void verifyVersion(JdbcTemplate jdbc, String expected80Prefix) {
        String actual = jdbc.queryForObject("SELECT VERSION()", String.class);
        if ("1".equals(System.getenv("RESERVE_TEST_MYSQL84"))) {
            assertThat(actual).isEqualTo("8.4.13");
        } else {
            assertThat(actual).startsWith(expected80Prefix);
        }
    }

    public enum Schema { CAPACITY, UPLOAD }

    public static void capacityDatabase(DynamicPropertyRegistry registry, Schema schema) {
        var fixture = Pattern.compile("jdbc:mysql://127\\.0\\.0\\.1:[0-9]{1,5}/reserve_release_capacity_([0-9a-f]{8})"
                + "\\?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC")
                .matcher(System.getenv().getOrDefault("RESERVE_CAPACITY_MYSQL_URL", ""));
        String user = System.getenv("RESERVE_CAPACITY_MYSQL_USER");
        String password = System.getenv("RESERVE_CAPACITY_MYSQL_PASSWORD");
        if (!fixture.matches() || !("reserve_capacity_test" + fixture.group(1)).equals(user)
                || password == null || password.isBlank()) {
            throw new IllegalStateException("A disposable loopback capacity fixture is required");
        }
        String url = schema == Schema.UPLOAD ? fixture.group().replace("/reserve_release_capacity_", "/reserve_release_upload_") : fixture.group();
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> user);
        registry.add("spring.datasource.password", () -> password);
        registry.add("spring.datasource.driver-class-name", () -> "com.mysql.cj.jdbc.Driver");
        // 비어 있는 임시 DB마다 한 번만 생성해요. 테스트 컨테이너 종료 시 스키마도 함께 사라져요.
        registry.add("spring.jpa.properties.jakarta.persistence.schema-generation.database.action", () -> "create");
        registry.add("spring.jpa.properties.hibernate.hbm2ddl.halt_on_error", () -> true);
    }

    public static MySQLContainer create(String database, boolean mysql84) {
        return new MySQLContainer(DockerImageName.parse(mysql84 ? MYSQL_84 : MYSQL_80))
                .withDatabaseName(database).withUsername("reserve_test").withPassword(UUID.randomUUID().toString())
                .withCommand("--performance-schema=OFF", "--innodb-buffer-pool-size=64M", "--skip-log-bin")
                .withCreateContainerCmdModifier(cmd -> cmd.getHostConfig().withPortBindings(
                        new PortBinding(Ports.Binding.bindIp("127.0.0.1"), ExposedPort.tcp(3306))));
    }
}

package kr.it.reserve.tools;

import jakarta.persistence.Embeddable;
import jakarta.persistence.Entity;
import jakarta.persistence.MappedSuperclass;
import org.hibernate.boot.MetadataSources;
import org.hibernate.boot.registry.StandardServiceRegistryBuilder;

import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.jar.JarFile;

/** Spring·예약 작업·외부 연동을 기동하지 않고 엔티티와 활성화할 JDBC 전용 표를 검증해요. */
class VerifyDatabaseSchema {
    private static final String NOTICES = "RESERVE_MAIL_CONSENT_NOTICE_ENABLED";
    private static final String DISPATCH = "RESERVE_MAIL_CONSENT_NOTICE_DISPATCH_ENABLED";
    private static final String NOTICE_TABLE = "marketing_consent_notice";

    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Expected the release JAR path");
        boolean notices = noticesEnabled(System.getenv(NOTICES), System.getenv(DISPATCH));
        String user = required("DB_USERNAME");
        if (!"reserve_app".equals(user)) throw new IllegalArgumentException("Use the restricted app account");
        Map<String, Object> settings = new HashMap<>();
        settings.put("hibernate.connection.url", required("SPRING_DATASOURCE_URL"));
        settings.put("hibernate.connection.username", user);
        settings.put("hibernate.connection.password", required("DB_PASSWORD"));
        settings.put("hibernate.connection.pool_size", "1");
        settings.put("hibernate.hbm2ddl.auto", "validate");
        settings.put("hibernate.implicit_naming_strategy", "org.springframework.boot.hibernate.SpringImplicitNamingStrategy");
        settings.put("hibernate.physical_naming_strategy", "org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy");
        var registry = new StandardServiceRegistryBuilder().applySettings(settings).build();
        try {
            var sources = new MetadataSources(registry);
            int models = addReleaseModels(sources, Path.of(args[0]));
            if (models < 1) throw new IllegalStateException("Release contains no entity models");
            try (var factory = sources.buildMetadata().buildSessionFactory()) {
                boolean slots = enabled("RESERVE_RESERVATION_SLOT_LOCK_ENABLED");
                boolean sweeps = enabled("RESERVE_SCHEDULER_LEASES_ENABLED");
                if (slots || sweeps || notices) {
                    try (var session = factory.openSession()) {
                        session.doWork(connection -> {
                            verifyLockTables(connection, slots, sweeps);
                            verifyConsentNotices(connection, notices);
                        });
                    }
                }
                System.out.println("PASS: release schema validates with restricted app account; models=" + models);
            }
        } finally {
            StandardServiceRegistryBuilder.destroy(registry);
        }
    }

    private static boolean enabled(String key) {
        return enabled(key, System.getenv(key));
    }

    private static boolean enabled(String key, String value) {
        if (value == null || "false".equalsIgnoreCase(value)) return false;
        if ("true".equalsIgnoreCase(value)) return true;
        throw new IllegalArgumentException("Invalid schema policy flag: " + key);
    }

    static boolean noticesEnabled(String notices, String dispatch) {
        boolean active = enabled(NOTICES, notices);
        if (enabled(DISPATCH, dispatch) && !active) {
            throw new IllegalArgumentException(DISPATCH + " requires " + NOTICES);
        }
        return active;
    }

    private record Column(String type, boolean nullable, String collation) {}

    static void verifyLockTables(Connection connection, boolean slots, boolean sweeps) throws SQLException {
        if (slots) verifyTable(connection, "reservation_slot_guard", Map.of(
                "store_id", new Column("bigint", false, null),
                "booking_date", new Column("date", false, null),
                "booking_time", new Column("time", false, null)),
                "store_id,booking_date,booking_time", "booking_date", null);
        if (sweeps) verifyTable(connection, "scheduled_job_lease", Map.of(
                "job_name", new Column("varchar(80)", false, "ascii_bin"),
                "owner_token", new Column("char(36)", true, "ascii_bin"),
                "available_at", new Column("datetime(6)", false, null)),
                "job_name", null, null);
    }

    static void verifyConsentNotices(Connection connection, boolean active) throws SQLException {
        if (!active) return;
        verifyTable(connection, NOTICE_TABLE, Map.ofEntries(
                Map.entry("history_id", new Column("bigint", false, null)),
                Map.entry("due_on", new Column("date", false, null)),
                Map.entry("local_only", new Column("tinyint(1)", false, null)),
                Map.entry("consent_on", new Column("date", false, null)),
                Map.entry("request_id", new Column("char(36)", false, null)),
                Map.entry("recipient_tag", new Column("binary(32)", true, null)),
                Map.entry("payload_hash", new Column("char(64)", true, null)),
                Map.entry("state", new Column("varchar(16)", false, null)),
                Map.entry("next_ms", new Column("bigint", false, null)),
                Map.entry("attempts", new Column("int", false, null)),
                Map.entry("first_attempt_ms", new Column("bigint", true, null)),
                Map.entry("lease_token", new Column("char(36)", true, null)),
                Map.entry("provider_id", new Column("varchar(128)", true, null)),
                Map.entry("reason", new Column("varchar(32)", true, null)),
                Map.entry("completed_ms", new Column("bigint", true, null))),
                "history_id,due_on,local_only", "local_only,state,next_ms", "request_id");
        try (var foreign = connection.prepareStatement("""
                SELECT k.column_name, k.referenced_table_name, k.referenced_column_name, r.delete_rule
                  FROM information_schema.key_column_usage k
                  JOIN information_schema.referential_constraints r
                    ON r.constraint_schema = k.constraint_schema AND r.table_name = k.table_name
                   AND r.constraint_name = k.constraint_name
                 WHERE k.table_schema = DATABASE() AND k.table_name = ? AND k.referenced_table_schema = DATABASE()
                """)) {
            foreign.setString(1, NOTICE_TABLE);
            try (var rows = foreign.executeQuery()) {
                if (!rows.next() || !"history_id".equals(rows.getString(1))
                        || !"marketing_consent_history".equals(rows.getString(2))
                        || !"marketing_consent_history_id".equals(rows.getString(3))
                        || !"CASCADE".equals(rows.getString(4)) || rows.next()) {
                    throw new IllegalStateException("Missing or incompatible history reference: " + NOTICE_TABLE);
                }
            }
        }
    }

    private static void verifyTable(Connection connection, String table, Map<String, Column> required,
                                    String primaryKey, String secondaryKey, String uniqueKey) throws SQLException {
        var missing = new HashMap<>(required);
        try (var columns = connection.prepareStatement("""
                SELECT c.column_name, c.column_type, c.is_nullable, c.collation_name, c.column_default, c.extra
                  FROM information_schema.columns c JOIN information_schema.tables t
                    ON t.table_schema = c.table_schema AND t.table_name = c.table_name
                 WHERE c.table_schema = DATABASE() AND c.table_name = ? AND t.engine = 'InnoDB'
                """)) {
            columns.setString(1, table);
            try (var rows = columns.executeQuery()) {
                while (rows.next()) {
                    String name = rows.getString(1);
                    String type = switch (rows.getString(2)) {
                        case "bigint(20)" -> "bigint";
                        case "int(11)" -> "int";
                        default -> rows.getString(2);
                    };
                    String collation = rows.getString(4);
                    if (NOTICE_TABLE.equals(table)) {
                        // 안내 표는 DB 기본 정렬을 사용해요. 새 행은 시도 횟수와 이전 요청 상태를 생략해요.
                        collation = null;
                        if (!Objects.equals("attempts".equals(name) ? "0" : null, rows.getString(5))
                                || !Objects.toString(rows.getString(6), "").isEmpty()) continue;
                    }
                    missing.remove(name, new Column(type, "YES".equals(rows.getString(3)), collation));
                }
            }
        }
        if (!missing.isEmpty()) {
            throw new IllegalStateException("Missing InnoDB table or incompatible columns: " + table + " " + missing.keySet());
        }
        boolean primary = false;
        boolean secondary = secondaryKey == null;
        boolean unique = uniqueKey == null;
        try (var keys = connection.prepareStatement("""
                SELECT index_name, non_unique,
                       GROUP_CONCAT(IF(sub_part IS NULL AND column_name IS NOT NULL AND is_visible = 'YES',
                                       column_name, '?') ORDER BY seq_in_index)
                  FROM information_schema.statistics
                 WHERE table_schema = DATABASE() AND table_name = ?
                 GROUP BY index_name, non_unique
                """)) {
            keys.setString(1, table);
            try (var rows = keys.executeQuery()) {
                while (rows.next()) {
                    var names = rows.getString(3);
                    if ("PRIMARY".equals(rows.getString(1))) primary = !rows.getBoolean(2) && primaryKey.equals(names);
                    else if (!rows.getBoolean(2)) {
                        // 잠금 표에는 추가 고유 키를 허용하지 않고 안내 표에만 요청 번호 한 개를 허용해요.
                        if (uniqueKey == null || unique || !uniqueKey.equals(names)) {
                            throw new IllegalStateException("Unexpected unique key: " + table);
                        }
                        unique = true;
                    } else if (secondaryKey != null && secondaryKey.equals(names)) secondary = true;
                }
            }
        }
        if (!primary || !secondary || !unique) throw new IllegalStateException("Missing or incompatible index: " + table);
    }

    static int addReleaseModels(MetadataSources sources, Path release) throws Exception {
        int models = 0;
        try (var jar = new JarFile(release.toFile())) {
            var mapping = jar.getJarEntry("BOOT-INF/classes/META-INF/orm.xml");
            // BootJar의 두 자원 경로에서 실제 후보의 매핑 원문만 읽는다.
            if (mapping == null) mapping = jar.getJarEntry("META-INF/orm.xml");
            if (mapping != null) {
                try (var xml = jar.getInputStream(mapping)) { sources.addInputStream(xml); }
            }
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                String name = entries.nextElement().getName();
                // Spring처럼 entity 디렉터리 밖의 엔티티도 포함한다.
                if (!name.startsWith("BOOT-INF/classes/kr/it/reserve/") || !name.endsWith(".class")) continue;
                String className = name.substring("BOOT-INF/classes/".length(), name.length() - 6).replace('/', '.');
                Class<?> model = Class.forName(className, false, VerifyDatabaseSchema.class.getClassLoader());
                if (model.isAnnotationPresent(Entity.class) || model.isAnnotationPresent(Embeddable.class)
                        || model.isAnnotationPresent(MappedSuperclass.class)) {
                    sources.addAnnotatedClass(model);
                    models++;
                }
            }
        }
        return models;
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalArgumentException("Missing " + name);
        return value;
    }
}

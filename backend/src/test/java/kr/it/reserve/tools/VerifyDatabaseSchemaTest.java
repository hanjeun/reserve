package kr.it.reserve.tools;

import kr.it.reserve.config.oauth2.events.OAuthSecurityEventRecord;
import kr.it.reserve.config.oauth2.subject.OAuthSubjectSecurity;
import kr.it.reserve.config.oauth2.outbox.OAuthUnlinkTask;
import kr.it.reserve.member.entity.Member;
import org.hibernate.boot.MetadataSources;
import org.hibernate.boot.registry.StandardServiceRegistryBuilder;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.jar.JarEntry;
import java.util.jar.JarOutputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class VerifyDatabaseSchemaTest {
    private static final String NOTICE_TABLE = "marketing_consent_notice";
    private static final String NOTICE_PRIMARY = "PRIMARY|0|history_id,due_on,local_only";
    private static final String NOTICE_REQUEST = "uk_consent_notice_request|0|request_id";
    private static final String NOTICE_DUE = "ix_consent_notice_due|1|local_only,state,next_ms";
    private static final String NOTICE_REFERENCE =
            "history_id|marketing_consent_history|marketing_consent_history_id|CASCADE";

    @TempDir
    Path temporary;

    @Test
    void disabledLocksDoNotRequireTheOptionalTables() throws Exception {
        var connection = mock(Connection.class);
        VerifyDatabaseSchema.verifyLockTables(connection, false, false);
        verifyNoInteractions(connection);
    }

    @Test
    void checksBothEnabledInnoDbTablesAndTheirKeysWithoutWriting() throws Exception {
        var connection = mock(Connection.class);
        var columns = query(connection, "information_schema.columns", slotColumns(), leaseColumns("datetime(6)", "YES"));
        var keys = query(connection, "information_schema.statistics",
                rows("PRIMARY|0|store_id,booking_date,booking_time", "retention|1|booking_date"),
                rows("PRIMARY|0|job_name"));
        VerifyDatabaseSchema.verifyLockTables(connection, true, true);
        for (var statements : List.of(columns, keys)) {
            verifyReadOnlyQuery(statements.getFirst(), "reservation_slot_guard");
            verifyReadOnlyQuery(statements.getLast(), "scheduled_job_lease");
        }
        verify(connection, times(4)).prepareStatement(argThat(sql -> sql != null && sql.startsWith("SELECT")));
        verifyNoMoreInteractions(connection);
    }

    private static void verifyReadOnlyQuery(PreparedStatement query, String table) throws SQLException {
        verify(query).setString(1, table);
        verify(query).executeQuery();
        verify(query).close();
        verifyNoMoreInteractions(query);
    }

    @Test
    void missingOrInexactLeaseSchemaCannotPassWithAnEntityOnlyCheck() throws Exception {
        for (var metadata : new ResultSet[]{rows(), leaseColumns("datetime", "YES"), leaseColumns("datetime(6)", "NO")}) {
            var connection = mock(Connection.class);
            query(connection, "information_schema.columns", metadata);
            assertThatThrownBy(() -> VerifyDatabaseSchema.verifyLockTables(connection, false, true))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("scheduled_job_lease");
        }
    }

    @Test
    void rejectsWrongSlotOrderMissingRetentionAndConflictingUniqueKeys() throws Exception {
        String primary = "PRIMARY|0|store_id,booking_date,booking_time";
        String retention = "retention|1|booking_date";
        for (var indexes : new ResultSet[]{rows("PRIMARY|0|booking_date,store_id,booking_time", retention),
                rows(primary), rows(primary, retention, "wrong|0|booking_date")}) {
            var connection = mock(Connection.class);
            query(connection, "information_schema.columns", slotColumns());
            query(connection, "information_schema.statistics", indexes);
            assertThatThrownBy(() -> VerifyDatabaseSchema.verifyLockTables(connection, true, false))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("reservation_slot_guard");
        }
    }

    @Test
    void consentNoticesAreOptionalButDispatchAloneCannotPass() throws Exception {
        var connection = mock(Connection.class);
        assertThat(VerifyDatabaseSchema.noticesEnabled(null, null)).isFalse();
        VerifyDatabaseSchema.verifyConsentNotices(connection, VerifyDatabaseSchema.noticesEnabled("false", "false"));
        verifyNoInteractions(connection);
        assertThat(VerifyDatabaseSchema.noticesEnabled("true", null)).isTrue();
        assertThat(VerifyDatabaseSchema.noticesEnabled("true", "false")).isTrue();
        assertThat(VerifyDatabaseSchema.noticesEnabled("true", "true")).isTrue();
        for (String flag : new String[]{null, "false"}) {
            assertThatThrownBy(() -> VerifyDatabaseSchema.noticesEnabled(flag, "true"))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("RESERVE_MAIL_CONSENT_NOTICE_ENABLED");
        }
        assertThatThrownBy(() -> VerifyDatabaseSchema.noticesEnabled("1", null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> VerifyDatabaseSchema.noticesEnabled("true", "yes"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void noticeLedgerRequiresInnoDbFullLengthKeysAndAnInSchemaReferenceWithoutWriting() throws Exception {
        var connection = mock(Connection.class);
        var columns = query(connection, "information_schema.columns", noticeColumns("attempts|int(11)|NO||0"));
        var keys = query(connection, "information_schema.statistics", rows(NOTICE_PRIMARY, NOTICE_REQUEST, NOTICE_DUE));
        var reference = query(connection, "information_schema.key_column_usage", rows(NOTICE_REFERENCE));
        VerifyDatabaseSchema.verifyConsentNotices(connection, true);
        for (var set : List.of(columns, keys, reference)) verifyReadOnlyQuery(set.getFirst(), NOTICE_TABLE);
        verify(connection).prepareStatement(argThat(sql -> sql != null && sql.startsWith("SELECT")
                && sql.contains("t.engine = 'InnoDB'") && sql.contains("c.table_schema = DATABASE()")));
        verify(connection).prepareStatement(argThat(sql -> sql != null && sql.startsWith("SELECT")
                && sql.contains("sub_part IS NULL") && sql.contains("is_visible = 'YES'")));
        verify(connection).prepareStatement(argThat(sql -> sql != null && sql.startsWith("SELECT")
                && sql.contains("information_schema.referential_constraints")
                && sql.contains("k.referenced_table_schema = DATABASE()")));
        verifyNoMoreInteractions(connection);
    }

    @Test
    void incompatibleNoticeColumnsAndAttemptDefaultsFailBeforeIndexChecks() throws Exception {
        for (var result : new ResultSet[]{rows(), noticeColumns("attempts|int|YES||0"),
                noticeColumns("attempts|int|NO"), noticeColumns("attempts|int|NO||1"),
                noticeColumns("attempts|int|NO||0|VIRTUAL GENERATED"), noticeColumns("attempts|int unsigned|NO||0")}) {
            var connection = mock(Connection.class);
            query(connection, "information_schema.columns", result);
            assertThatThrownBy(() -> VerifyDatabaseSchema.verifyConsentNotices(connection, true))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining(NOTICE_TABLE);
        }
    }

    @Test
    void rejectsAmbiguousDuplicateSuppressionAndBrokenDueOrdering() throws Exception {
        for (var keys : new ResultSet[]{
                rows("PRIMARY|0|due_on,history_id,local_only", NOTICE_REQUEST, NOTICE_DUE),
                rows(NOTICE_PRIMARY, NOTICE_DUE),
                rows(NOTICE_PRIMARY, "request|1|request_id", NOTICE_DUE),
                rows(NOTICE_PRIMARY, "request|0|?", NOTICE_DUE),
                rows(NOTICE_PRIMARY, NOTICE_REQUEST, NOTICE_DUE, "extra|0|history_id"),
                rows(NOTICE_PRIMARY, NOTICE_REQUEST),
                rows(NOTICE_PRIMARY, NOTICE_REQUEST, "wrong|1|state,local_only,next_ms")}) {
            var connection = mock(Connection.class);
            query(connection, "information_schema.columns", noticeColumns("attempts|int|NO||0"));
            query(connection, "information_schema.statistics", keys);
            assertThatThrownBy(() -> VerifyDatabaseSchema.verifyConsentNotices(connection, true))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining(NOTICE_TABLE);
        }
    }

    @Test
    void noticesRequireTheSingleHistoryReferenceAndDeleteRule() throws Exception {
        for (var references : new ResultSet[]{rows(), rows(NOTICE_REFERENCE, NOTICE_REFERENCE),
                rows(NOTICE_REFERENCE.replace("CASCADE", "RESTRICT")),
                rows(NOTICE_REFERENCE.replace("marketing_consent_history_id", "member_id")),
                rows(NOTICE_REFERENCE.replace("marketing_consent_history|", "member|"))}) {
            var connection = mock(Connection.class);
            query(connection, "information_schema.columns", noticeColumns("attempts|int|NO||0"));
            query(connection, "information_schema.statistics", rows(NOTICE_PRIMARY, NOTICE_REQUEST, NOTICE_DUE));
            query(connection, "information_schema.key_column_usage", references);
            assertThatThrownBy(() -> VerifyDatabaseSchema.verifyConsentNotices(connection, true))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining(NOTICE_TABLE);
        }
    }

    private static ResultSet noticeColumns(String attempts) throws SQLException {
        return rows("history_id|bigint(20)|NO", "due_on|date|NO", "local_only|tinyint(1)|NO", "consent_on|date|NO",
                "request_id|char(36)|NO|utf8mb4_0900_ai_ci", "recipient_tag|binary(32)|YES",
                "payload_hash|char(64)|YES|utf8mb4_bin", "state|varchar(16)|NO|utf8mb4_bin", "next_ms|bigint|NO",
                attempts, "first_attempt_ms|bigint|YES", "lease_token|char(36)|YES|utf8mb4_bin",
                "provider_id|varchar(128)|YES|utf8mb4_bin", "reason|varchar(32)|YES|utf8mb4_bin", "completed_ms|bigint|YES");
    }

    private static ResultSet slotColumns() throws SQLException {
        return rows("store_id|bigint|NO", "booking_date|date|NO", "booking_time|time|NO");
    }

    private static ResultSet leaseColumns(String timeType, String nullable) throws SQLException {
        return rows("job_name|varchar(80)|NO|ascii_bin", "owner_token|char(36)|" + nullable + "|ascii_bin",
                "available_at|" + timeType + "|NO");
    }

    private static List<PreparedStatement> query(Connection connection, String table, ResultSet... results) throws SQLException {
        // 같은 SQL이어도 prepareStatement 호출마다 독립적으로 닫히는 문장을 반환해요.
        var statements = new ArrayList<PreparedStatement>();
        for (var result : results) {
            var statement = mock(PreparedStatement.class);
            when(statement.executeQuery()).thenReturn(result);
            statements.add(statement);
        }
        var prepared = statements.iterator();
        when(connection.prepareStatement(argThat(sql -> sql != null && sql.startsWith("SELECT") && sql.contains(table))))
                .thenAnswer(ignored -> prepared.next());
        return statements;
    }

    private static ResultSet rows(String... data) throws SQLException {
        var result = mock(ResultSet.class);
        var cursor = new AtomicInteger(-1);
        when(result.next()).thenAnswer(call -> cursor.incrementAndGet() < data.length);
        when(result.getString(anyInt())).thenAnswer(call -> {
            var row = data[cursor.get()].split("\\|");
            int column = call.getArgument(0);
            return column > row.length ? null : row[column - 1];
        });
        when(result.getBoolean(2)).thenAnswer(call -> data[cursor.get()].contains("|1|"));
        return result;
    }

    @Test
    void releaseScanIncludesOAuthEntitiesOutsideEntityDirectories() throws Exception {
        Path release = temporary.resolve("outside-entity.jar");
        try (var output = new JarOutputStream(Files.newOutputStream(release))) {
            for (Class<?> type : new Class<?>[]{OAuthSecurityEventRecord.class, OAuthSubjectSecurity.class, OAuthUnlinkTask.class, VerifyDatabaseSchema.class}) {
                String resource = type.getName().replace('.', '/') + ".class";
                output.putNextEntry(new JarEntry("BOOT-INF/classes/" + resource));
                try (var input = type.getClassLoader().getResourceAsStream(resource)) {
                    input.transferTo(output);
                }
                output.closeEntry();
            }
        }
        var registry = registry();
        try {
            var sources = new MetadataSources(registry);
            assertThat(VerifyDatabaseSchema.addReleaseModels(sources, release)).isEqualTo(3);
            var metadata = sources.buildMetadata();
            assertThat(metadata.getEntityBinding(OAuthSecurityEventRecord.class.getName())).isNotNull();
            assertThat(metadata.getEntityBinding(OAuthSubjectSecurity.class.getName())).isNotNull();
            assertThat(metadata.getEntityBinding(OAuthUnlinkTask.class.getName())).isNotNull();
        } finally {
            StandardServiceRegistryBuilder.destroy(registry);
        }
    }

    @Test
    void currentMappingsAndTokenConverterCanBuildWithoutSpringOrDatabaseAccess() throws Exception {
        Path classes = Path.of(Member.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        Path release = temporary.resolve("current-mappings.jar");
        try (var output = new JarOutputStream(Files.newOutputStream(release)); var paths = Files.walk(classes)) {
            for (Path entry : paths.filter(path -> Files.isRegularFile(path) && path.toString().endsWith(".class")).toList()) {
                output.putNextEntry(new JarEntry("BOOT-INF/classes/" + classes.relativize(entry).toString().replace('\\', '/')));
                Files.copy(entry, output);
                output.closeEntry();
            }
            try (var mapping = Member.class.getClassLoader().getResourceAsStream("META-INF/orm.xml")) {
                if (mapping != null) {
                    output.putNextEntry(new JarEntry("META-INF/orm.xml"));
                    mapping.transferTo(output);
                    output.closeEntry();
                }
            }
        }
        var registry = registry();
        try {
            var sources = new MetadataSources(registry);
            assertThat(VerifyDatabaseSchema.addReleaseModels(sources, release)).isGreaterThan(2);
            try (var factory = sources.buildMetadata().buildSessionFactory()) {
                assertThat(factory.getMetamodel().entity(Member.class)).isNotNull();
                assertThat(factory.getMetamodel().entity(OAuthSecurityEventRecord.class)).isNotNull();
                assertThat(factory.getMetamodel().entity(OAuthSubjectSecurity.class)).isNotNull();
                assertThat(factory.getMetamodel().entity(OAuthUnlinkTask.class)).isNotNull();
            }
        } finally {
            StandardServiceRegistryBuilder.destroy(registry);
        }
    }

    private static org.hibernate.boot.registry.StandardServiceRegistry registry() {
        return new StandardServiceRegistryBuilder()
                .applySetting("hibernate.dialect", "org.hibernate.dialect.MySQLDialect")
                .applySetting("hibernate.boot.allow_jdbc_metadata_access", "false")
                .applySetting("hibernate.hbm2ddl.auto", "none")
                .applySetting("hibernate.physical_naming_strategy", "org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy")
                .build();
    }
}

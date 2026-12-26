package kr.it.reserve.file;

import kr.it.reserve.testsupport.IsolatedMySql;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@DirtiesContext
@EnabledIfEnvironmentVariable(named = "RESERVE_CAPACITY_MYSQL_TEST", matches = "1")
class StagedUploadMySqlTest extends StagedUploadIntegrationTest {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        IsolatedMySql.capacityDatabase(registry, IsolatedMySql.Schema.UPLOAD);
    }
}

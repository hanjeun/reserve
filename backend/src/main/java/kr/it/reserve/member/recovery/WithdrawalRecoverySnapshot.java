package kr.it.reserve.member.recovery;

import kr.it.reserve.lifecycle.service.WithdrawalStoreSettings;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;

public record WithdrawalRecoverySnapshot(List<WithdrawalStoreSettings.Setup> stores, long completedReservations, long otherClosedReservations,
        long publishedPosts, long draftPosts) {

    static WithdrawalRecoverySnapshot capture(JdbcTemplate jdbc, long id, List<WithdrawalStoreSettings.Setup> setups) {
        long completed = count(jdbc, "SELECT COUNT(*) FROM reservation WHERE member_id=? AND status='COMPLETED'", id);
        long closed = count(jdbc, "SELECT COUNT(*) FROM reservation WHERE member_id=? AND status IN ('REJECTED','CANCELLED','NO_SHOW')", id);
        String posts = "SELECT COUNT(*) FROM feed_post p JOIN feed_profile f ON f.profile_id=p.profile_id"
                + " WHERE f.member_id=? AND p.news_promotion_id IS NULL AND p.state=?";
        return new WithdrawalRecoverySnapshot(setups, completed, closed,
                count(jdbc, posts, id, "PUBLISHED"), count(jdbc, posts, id, "DRAFT"));
    }

    private static long count(JdbcTemplate jdbc, String sql, Object... parameters) {
        Long count = jdbc.queryForObject(sql, Long.class, parameters);
        return count == null ? 0 : count;
    }
}

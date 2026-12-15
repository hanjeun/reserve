package kr.it.reserve.member.service;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Repository
@RequiredArgsConstructor
class MemberPlanTestOrders {
    enum Refund { NONE, REVIEW, REFUNDED }

    record Order(Instant approvedAt, Instant periodEnd, int amount, boolean renew, Refund refund) {}

    record GatewayOrder(String merchantUid, String storeId, String channelKey, int amount, String policyVersion,
                        Instant acceptedAt, boolean dispatched, Instant approvedAt, boolean closed, String paymentBrand) {
        GatewayOrder(String merchantUid, String storeId, String channelKey, int amount, String policyVersion,
                     Instant acceptedAt, boolean dispatched, Instant approvedAt, boolean closed) {
            this(merchantUid, storeId, channelKey, amount, policyVersion, acceptedAt, dispatched, approvedAt, closed, "CARD");
        }

        MemberPlanService.GatewayTestMethod paymentMethod() {
            return new MemberPlanService.GatewayTestMethod(paymentBrand, channelKey);
        }
    }

    private final JdbcTemplate jdbc;

    Optional<Order> find(long memberId) {
        return jdbc.query("""
                SELECT approved_epoch, end_epoch, amount, renew, refund_state
                  FROM member_plan_test_order WHERE member_id = ?
                """, (rs, index) -> new Order(Instant.ofEpochSecond(rs.getLong("approved_epoch")),
                Instant.ofEpochSecond(rs.getLong("end_epoch")), rs.getInt("amount"), rs.getBoolean("renew"),
                Refund.valueOf(rs.getString("refund_state"))), memberId).stream().findFirst();
    }

    void create(long memberId, Order order, String policyVersion) {
        jdbc.update("""
                INSERT INTO member_plan_test_order (member_id, approved_epoch, end_epoch, amount, renew, refund_state)
                VALUES (?, ?, ?, ?, ?, ?)
                """, memberId, order.approvedAt().getEpochSecond(), order.periodEnd().getEpochSecond(),
                order.amount(), order.renew(), order.refund().name());
        jdbc.update("""
                INSERT INTO member_plan_test_order_consent (member_id, policy_version, terms_accepted_epoch, renewal_consented)
                VALUES (?, ?, ?, ?)
                """, memberId, policyVersion, order.approvedAt().getEpochSecond(), order.renew());
    }

    Optional<Instant> renewalAnchor(long memberId, String policyVersion) {
        return jdbc.query("""
                SELECT terms_accepted_epoch FROM member_plan_test_order_consent
                 WHERE member_id = ? AND policy_version = ? AND renewal_consented = true
                """, (rs, index) -> Instant.ofEpochSecond(rs.getLong(1)), memberId, policyVersion).stream().findFirst();
    }

    void advance(long memberId, Order order, Instant approvedAt, Instant periodEnd) {
        // 이용 기간별로 한 번만 보관하고 최초 동의 기록은 그대로 둬요.
        jdbc.update("""
                INSERT INTO member_plan_test_past_period (member_id, approved_epoch, end_epoch, amount)
                VALUES (?, ?, ?, ?)
                """, memberId, order.approvedAt().getEpochSecond(), order.periodEnd().getEpochSecond(), order.amount());
        int updated = jdbc.update("""
                UPDATE member_plan_test_order SET approved_epoch = ?, end_epoch = ?
                 WHERE member_id = ? AND end_epoch = ? AND renew = true AND refund_state = 'NONE'
                """, approvedAt.getEpochSecond(), periodEnd.getEpochSecond(), memberId, order.periodEnd().getEpochSecond());
        if (updated != 1) throw new IllegalStateException("Mock subscription period changed");
    }

    void endRenewal(long memberId) {
        jdbc.update("UPDATE member_plan_test_order SET renew = false WHERE member_id = ? AND renew = true", memberId);
    }

    void recordRefund(long memberId, Refund refund, Instant requestedAt) {
        jdbc.update("""
                UPDATE member_plan_test_order SET refund_state = ?, refund_epoch = ?, renew = false
                 WHERE member_id = ? AND refund_state = 'NONE'
                """, refund.name(), requestedAt.getEpochSecond(), memberId);
    }

    Optional<GatewayOrder> findActiveGatewayOrder(long memberId) {
        return findGatewayOrder("""
                WHERE member_id = ? AND closed_epoch IS NULL AND approved_epoch IS NULL
                ORDER BY accepted_epoch DESC, merchant_uid DESC LIMIT 1
                """, memberId);
    }

    Optional<GatewayOrder> findGatewayOrder(long memberId, String merchantUid) {
        return findGatewayOrder("WHERE member_id = ? AND merchant_uid = ?", memberId, merchantUid);
    }

    private Optional<GatewayOrder> findGatewayOrder(String condition, Object... arguments) {
        return jdbc.query("""
                SELECT merchant_uid, store_id, channel_key, amount, policy_version, accepted_epoch, dispatched, approved_epoch, closed_epoch, payment_brand
                  FROM member_plan_gateway_test_order
                """ + condition, (rs, index) -> {
            Long approved = rs.getObject("approved_epoch", Long.class);
            return new GatewayOrder(rs.getString("merchant_uid"), rs.getString("store_id"), rs.getString("channel_key"),
                    rs.getInt("amount"), rs.getString("policy_version"), Instant.ofEpochSecond(rs.getLong("accepted_epoch")),
                    rs.getBoolean("dispatched"), approved == null ? null : Instant.ofEpochSecond(approved),
                    rs.getObject("closed_epoch", Long.class) != null, rs.getString("payment_brand"));
        }, arguments).stream().findFirst();
    }

    List<MemberPlanService.TestPayment> approvedPayments(long memberId) {
        return jdbc.query("""
                SELECT merchant_uid, payment_brand, amount, approved_epoch, end_epoch
                  FROM member_plan_gateway_test_order
                 WHERE member_id = ? AND closed_epoch IS NULL AND approved_epoch IS NOT NULL
                 ORDER BY approved_epoch DESC, merchant_uid DESC LIMIT 20
                """, (rs, index) -> new MemberPlanService.TestPayment(rs.getString("merchant_uid"),
                rs.getString("payment_brand"), rs.getInt("amount"), Instant.ofEpochSecond(rs.getLong("approved_epoch")),
                Instant.ofEpochSecond(rs.getLong("end_epoch"))), memberId);
    }

    void createGatewayOrder(long memberId, GatewayOrder order) {
        jdbc.update("""
                INSERT INTO member_plan_gateway_test_order
                    (member_id, merchant_uid, store_id, channel_key, amount, policy_version, accepted_epoch, payment_brand)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, memberId, order.merchantUid(), order.storeId(), order.channelKey(), order.amount(), order.policyVersion(),
                order.acceptedAt().getEpochSecond(), order.paymentBrand());
    }

    void markGatewayDispatched(String merchantUid) {
        jdbc.update("UPDATE member_plan_gateway_test_order SET dispatched = true WHERE merchant_uid = ?", merchantUid);
    }

    void approveGatewayOrder(String merchantUid, Instant approvedAt, Instant periodEnd) {
        jdbc.update("UPDATE member_plan_gateway_test_order SET approved_epoch = ?, end_epoch = ? WHERE merchant_uid = ?",
                approvedAt.getEpochSecond(), periodEnd.getEpochSecond(), merchantUid);
    }

    void closeGatewayOrder(String merchantUid, Instant closedAt) {
        jdbc.update("UPDATE member_plan_gateway_test_order SET closed_epoch = ? WHERE merchant_uid = ?",
                closedAt.getEpochSecond(), merchantUid);
    }
}

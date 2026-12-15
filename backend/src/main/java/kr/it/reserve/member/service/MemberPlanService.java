package kr.it.reserve.member.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import kr.it.reserve.global.error.BusinessException;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.member.dto.MemberBadges;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.PublicBadgePreference;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

import static kr.it.reserve.member.service.MemberPlanTestOrders.GatewayOrder;
import static kr.it.reserve.member.service.MemberPlanTestOrders.Order;
import static kr.it.reserve.member.service.MemberPlanTestOrders.Refund;

@Service
@RequiredArgsConstructor
public class MemberPlanService {
    private static final int FREE_STORE_LIMIT = 5;
    private static final int PRO_STORE_LIMIT = 20;
    private static final int MONTHLY_PRICE_DRAFT_WON = 9_900;
    private static final String TEST_POLICY_VERSION = "pro-test-v2";
    private static final String GATEWAY_TEST_POLICY_VERSION = "pro-card-test-v2";
    private static final List<String> TEST_EASY_PAY_BRANDS = List.of("NAVERPAY", "KAKAOPAY", "TOSSPAY", "SAMSUNGPAY", "APPLEPAY");
    private static final Pattern TEST_CHANNEL_KEY = Pattern.compile("channel-key-[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
    private static final Profiles DEPLOYMENT_PROFILE = Profiles.of("!local & (prod | blue | green)");
    private static final Profiles TEST_CHECKOUT_PROFILE = Profiles.of("local & !prod & !blue & !green");

    private final MemberRepository members;
    private final StoreCounts stores;

    public interface StoreCounts {
        long countByOwnerIdAndDeletedAtIsNull(Long ownerId);
    }
    private final Environment environment;
    private final MemberPlanTestOrders testOrders;

    @org.springframework.beans.factory.annotation.Value("${reserve.business-plan.enabled:false}")
    private boolean enabled;

    // 호환 복구 버전이 준비되기 전에는 신규 등록만 막고 기존 공간 보호는 유지한다.
    @org.springframework.beans.factory.annotation.Value("${reserve.store.personal-registration-marker:}")
    private String registrationMarker = "";

    public boolean enabled() {
        return enabled;
    }

    public boolean canPreviewStoreFaq(Member member) {
        return member != null && !member.isAccountProtected() && member.hasPro(Instant.now())
                && (enabled && member.isBusiness()
                    || localCheckout() && testCheckoutAccount(member) && (member.isBusiness() || member.isAdmin()));
    }

    public record Plan(boolean business, boolean pro, Instant proUntil, long registeredStores, Integer storeLimit, boolean unlimitedStoreRegistration,
                       boolean canPreviewStoreFaq,
                       int freeStoreLimit, int proStoreLimit, boolean publicBadgesVisible,
                       @JsonInclude(JsonInclude.Include.NON_NULL) PublicBadgePreference publicBadgePreference, MemberBadges badges, Offer offer,
                       @JsonInclude(JsonInclude.Include.NON_NULL) TestBilling testBilling,
                       @JsonInclude(JsonInclude.Include.NON_NULL) TestPayment testPayment,
                       @JsonInclude(JsonInclude.Include.NON_EMPTY) List<TestPayment> testPayments) {}

    public record Offer(int monthlyPriceDraftWon, boolean testCheckoutAvailable,
                        @JsonInclude(JsonInclude.Include.NON_NULL) String testPolicyVersion,
                        @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean gatewayTestCheckout,
                        @JsonInclude(JsonInclude.Include.NON_NULL) String pendingTestPaymentId,
                        @JsonInclude(JsonInclude.Include.NON_NULL) Integer gatewayTestResumeAmountWon,
                        @JsonInclude(JsonInclude.Include.NON_EMPTY) List<GatewayTestMethod> gatewayTestMethods) {}
    public record GatewayTestMethod(String brand, String channelKey) {}
    public record TestCheckout(String policyVersion, int amount, boolean termsAccepted, boolean renew, GatewayTestMethod paymentMethod) {
        public TestCheckout(String policyVersion, int amount, boolean termsAccepted, boolean renew) {
            this(policyVersion, amount, termsAccepted, renew, null);
        }
    }
    public record GatewayTestPreparation(String merchantUid, String storeId, int amount, String productName, String testCardChannelKey,
                                         GatewayTestMethod paymentMethod,
                                         @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean dispatched) {}
    public record TestBilling(int amount, boolean renew, Instant approvedAt, Instant periodEnd, Instant fullRefundUntil,
                              boolean fullRefundAvailable, String refundState) {}
    public record TestPayment(String merchantUid, String brand, int amount, Instant approvedAt, Instant periodEnd) {}

    @Transactional(readOnly = true)
    public Plan get(Long memberId) {
        Member member = members.findByIdAndDeletedAtIsNull(memberId).orElseThrow(MemberPlanService::unavailable);
        if (localCheckout() && !available(member)) return null;
        requireAvailable(member);
        return describe(member);
    }

    @Transactional
    public Plan changeBadgeVisibility(Long memberId, boolean visible) {
        Member member = members.findActiveByIdForUpdate(memberId).orElseThrow(MemberPlanService::unavailable);
        requireAvailable(member);
        member.setPublicBadgesVisible(visible);
        return describe(member);
    }

    @Transactional
    public Plan changeBadgePreference(Long memberId, PublicBadgePreference preference) {
        Member member = members.findActiveByIdForUpdate(memberId).orElseThrow(MemberPlanService::unavailable);
        requireAvailable(member);
        if (preference == null || MemberBadges.preferenceFor(member, Instant.now()) == null
                || preference == PublicBadgePreference.ADMINISTRATOR && !member.isAdmin()
                || preference == PublicBadgePreference.VERIFIED_BUSINESS && member.isAdmin()) {
            throw new BusinessException("현재 회원이 표시할 수 있는 배지를 선택해주세요.", HttpStatus.CONFLICT);
        }
        member.setPublicBadgePreference(preference);
        member.setPublicBadgesVisible(true);
        return describe(member);
    }

    @Transactional
    public Plan completeTestCheckout(Long memberId, TestCheckout checkout) {
        Member member = lockLocalAccount(memberId);
        if (testOrders.find(memberId).isEmpty() && member.getBusinessProUntil() == null) {
            if (testCardChannelKey() != null) throw new BusinessException("테스트 결제창에서 진행해주세요.", HttpStatus.CONFLICT);
            requireCheckoutTerms(checkout, TEST_POLICY_VERSION, MONTHLY_PRICE_DRAFT_WON);
            Instant approvedAt = Instant.now().truncatedTo(ChronoUnit.SECONDS);
            Instant periodEnd = testPeriodEnd(approvedAt);
            testOrders.create(memberId, new Order(approvedAt, periodEnd, MONTHLY_PRICE_DRAFT_WON, checkout.renew(), Refund.NONE),
                    TEST_POLICY_VERSION);
            member.setBusinessProUntil(LocalDateTime.ofInstant(periodEnd, ZoneOffset.UTC));
        }
        return describe(member);
    }

    @Transactional
    public GatewayTestPreparation prepareGatewayTestPayment(Long memberId, TestCheckout checkout, String storeId) {
        Member member = lockTestAccount(memberId);
        String cardKey = requireTestCardChannel();
        requireNewTestEntitlement(member);
        GatewayOrder existing = testOrders.findActiveGatewayOrder(memberId).orElse(null);
        var policyVersion = existing == null ? GATEWAY_TEST_POLICY_VERSION : existing.policyVersion();
        int amount = existing == null ? MONTHLY_PRICE_DRAFT_WON : existing.amount();
        requireCheckoutTerms(checkout, policyVersion, amount);
        if (checkout.renew() || storeId == null || storeId.isBlank() || storeId.length() > 80) {
            throw new BusinessException("테스트 결제 설정을 확인해주세요.", HttpStatus.BAD_REQUEST);
        }
        var method = checkout.paymentMethod() == null ? new GatewayTestMethod("CARD", cardKey) : checkout.paymentMethod();
        requireGatewayTestMethod(cardKey, method);
        if (existing != null && (!storeId.equals(existing.storeId())
                || existing.dispatched() && !existing.paymentMethod().equals(method))) {
            throw new BusinessException("기존 테스트 주문의 결제 상태를 확인해주세요.", HttpStatus.CONFLICT);
        }
        if (existing != null && !existing.paymentMethod().equals(method)) {
            // 결제창에 전달한 주문은 같은 식별자로 다른 결제수단을 발급하지 않는다.
            testOrders.closeGatewayOrder(existing.merchantUid(), Instant.now());
            existing = null;
        }
        GatewayOrder order = existing;
        if (order == null) {
            order = new GatewayOrder("PRO" + UUID.randomUUID().toString().replace("-", ""), storeId, method.channelKey(),
                    amount, policyVersion, Instant.now(), false, null, false, method.brand());
            testOrders.createGatewayOrder(memberId, order);
        }
        return new GatewayTestPreparation(order.merchantUid(), order.storeId(), order.amount(), "RESERVE 프로 1개월", cardKey, method, order.dispatched());
    }

    @Transactional
    public void dispatchGatewayTestPayment(Long memberId, String merchantUid) {
        Member member = lockTestAccount(memberId);
        requireNewTestEntitlement(member);
        GatewayOrder order = requireGatewayOrder(memberId, merchantUid);
        if (order.dispatched() || order.closed() || order.approvedAt() != null) throw new BusinessException("기존 테스트 주문의 결제 상태를 확인해주세요.", HttpStatus.CONFLICT);
        requireGatewayTestMethod(requireTestCardChannel(), order.paymentMethod());
        testOrders.markGatewayDispatched(order.merchantUid());
    }

    @Transactional(readOnly = true)
    public GatewayOrder getDispatchedGatewayTestOrder(Long memberId, String merchantUid) {
        Member member = members.findByIdAndDeletedAtIsNull(memberId).orElseThrow(MemberPlanService::unavailable);
        if (!testCheckoutAccount(member)) throw unavailable();
        return requireDispatchedGatewayOrder(memberId, merchantUid);
    }

    @Transactional
    public Plan confirmGatewayTestReopen(Long memberId, String merchantUid) {
        Member member = lockTestAccount(memberId);
        GatewayOrder order = requireDispatchedGatewayOrder(memberId, merchantUid);
        if (order.closed() || order.approvedAt() != null) return describe(member);
        requireNewTestEntitlement(member);
        requireGatewayTestMethod(requireTestCardChannel(), order.paymentMethod());
        return null;
    }

    @Transactional
    public Plan activateGatewayTestOrder(Long memberId, String merchantUid, Instant approvedAt) {
        Member member = lockTestAccount(memberId);
        GatewayOrder order = requireDispatchedGatewayOrder(memberId, merchantUid);
        if (order.closed()) throw new BusinessException("종료된 테스트 주문이에요.", HttpStatus.CONFLICT);
        if (order.approvedAt() == null) {
            requireNewTestEntitlement(member);
            Instant periodEnd = testPeriodEnd(approvedAt);
            testOrders.approveGatewayOrder(order.merchantUid(), approvedAt, periodEnd);
            member.setBusinessProUntil(LocalDateTime.ofInstant(periodEnd, ZoneOffset.UTC));
        }
        return describe(member);
    }

    @Transactional
    public Plan closeGatewayTestOrder(Long memberId, String merchantUid) {
        Member member = lockTestAccount(memberId);
        GatewayOrder order = requireDispatchedGatewayOrder(memberId, merchantUid);
        if (!order.closed() && order.approvedAt() == null) testOrders.closeGatewayOrder(order.merchantUid(), Instant.now());
        return describe(member);
    }

    private GatewayOrder requireDispatchedGatewayOrder(Long memberId, String merchantUid) {
        GatewayOrder order = requireGatewayOrder(memberId, merchantUid);
        if (!order.dispatched()) throw new BusinessException("테스트 결제창을 먼저 열어주세요.", HttpStatus.CONFLICT);
        return order;
    }

    private GatewayOrder requireGatewayOrder(Long memberId, String merchantUid) {
        if (merchantUid == null || merchantUid.isBlank() || merchantUid.length() > 40) {
            throw new BusinessException("테스트 주문 번호를 확인해주세요.", HttpStatus.BAD_REQUEST);
        }
        requireTestCardChannel();
        return testOrders.findGatewayOrder(memberId, merchantUid)
                .orElseThrow(() -> new BusinessException("테스트 주문을 찾을 수 없어요.", HttpStatus.NOT_FOUND));
    }

    private void requireNewTestEntitlement(Member member) {
        if (member.hasPro(Instant.now()) || (localCheckout() && testOrders.find(member.getId()).isPresent())) {
            throw new BusinessException("이 계정의 테스트 이용 내역을 확인해주세요.", HttpStatus.CONFLICT);
        }
    }

    private static void requireCheckoutTerms(TestCheckout checkout, String policyVersion, int amount) {
        if (checkout == null || !checkout.termsAccepted()) {
            throw new BusinessException("결제 및 환불 조건을 먼저 확인해주세요.", HttpStatus.BAD_REQUEST);
        }
        if (!policyVersion.equals(checkout.policyVersion()) || checkout.amount() != amount) {
            throw new BusinessException("결제 조건이 바뀌었어요. 플랜 화면을 다시 열어 확인해주세요.", HttpStatus.CONFLICT);
        }
    }

    public static boolean gatewayEnvironment(Environment env) {
        return env.acceptsProfiles(TEST_CHECKOUT_PROFILE)
                || env.acceptsProfiles(DEPLOYMENT_PROFILE)
                    && env.getProperty("reserve.business-plan.enabled", Boolean.class, false)
                    && env.getProperty("reserve.business-plan.gateway-test-enabled", Boolean.class, false);
    }

    private String testCardChannelKey() {
        String value = environment.getProperty("reserve.business-plan.test-card-channel-key", "");
        boolean allowed = localCheckout() ? "127.0.0.1".equals(environment.getProperty("server.address"))
                : enabled && gatewayEnvironment(environment);
        return allowed && TEST_CHANNEL_KEY.matcher(value).matches() ? value : null;
    }

    private List<GatewayTestMethod> gatewayTestMethods(String cardKey) {
        var methods = new ArrayList<GatewayTestMethod>();
        methods.add(new GatewayTestMethod("CARD", cardKey));
        var kcpBrands = List.of(environment.getProperty("reserve.business-plan.test-kcp-easy-pay-providers", "")
                .toUpperCase(Locale.ROOT).split("\\s*,\\s*"));
        for (String brand : TEST_EASY_PAY_BRANDS) {
            String key = environment.getProperty("reserve.business-plan.test-" + brand.toLowerCase(Locale.ROOT) + "-channel-key", "");
            if (!localCheckout()) {
                boolean directNaver = brand.equals("NAVERPAY") && TEST_CHANNEL_KEY.matcher(key).matches();
                if (!directNaver) {
                    if (!List.of("NAVERPAY", "SAMSUNGPAY", "APPLEPAY").contains(brand) || !kcpBrands.contains(brand)) continue;
                    key = cardKey;
                }
            }
            if (TEST_CHANNEL_KEY.matcher(key).matches()) methods.add(new GatewayTestMethod(brand, key));
        }
        return methods;
    }

    private void requireGatewayTestMethod(String cardKey, GatewayTestMethod method) {
        if (!gatewayTestMethods(cardKey).contains(method)) {
            throw new BusinessException("사용할 수 있는 테스트 결제 수단을 선택해주세요.", HttpStatus.BAD_REQUEST);
        }
    }

    private String requireTestCardChannel() {
        String key = testCardChannelKey();
        if (key == null) throw new BusinessException("테스트 카드 결제를 사용할 수 없어요.", HttpStatus.NOT_FOUND);
        return key;
    }

    @Transactional
    public boolean renewDueTestOrder(Long memberId, Instant now) {
        if (!localCheckout() || testCardChannelKey() != null
                || !memberId.equals(environment.getProperty("reserve.business-plan.test-member-id", Long.class))) return false;
        Member member = members.findActiveByIdForUpdate(memberId).orElse(null);
        if (member == null || !testCheckoutAccount(member)) return false;
        Order order = testOrders.find(memberId).orElse(null);
        if (order == null || !order.renew() || order.refund() != Refund.NONE || now.isBefore(order.periodEnd())) return false;
        Instant anchor = testOrders.renewalAnchor(memberId, TEST_POLICY_VERSION).orElse(null);
        if (anchor == null || order.amount() != MONTHLY_PRICE_DRAFT_WON
                || !LocalDateTime.ofInstant(order.periodEnd(), ZoneOffset.UTC).equals(member.getBusinessProUntil())) {
            testOrders.endRenewal(memberId);
            return false;
        }
        // 1월 31일에 시작하면 2월 말일을 거쳐 3월 31일로 돌아와요.
        var start = anchor.atZone(ServiceTime.ZONE);
        var end = order.periodEnd().atZone(ServiceTime.ZONE);
        long months = ChronoUnit.MONTHS.between(start.toLocalDate().withDayOfMonth(1), end.toLocalDate().withDayOfMonth(1));
        Instant next = start.plusMonths(months + 1).toInstant();
        if (months < 1 || !start.plusMonths(months).equals(end) || !now.isBefore(next)) {
            // 한 회차 이상 놓친 모의 결제를 뒤늦게 누적 청구하지 않아요.
            testOrders.endRenewal(memberId);
            return false;
        }
        testOrders.advance(memberId, order, now.truncatedTo(ChronoUnit.SECONDS), next);
        member.setBusinessProUntil(LocalDateTime.ofInstant(next, ZoneOffset.UTC));
        return true;
    }

    @Transactional
    public Plan endTestRenewal(Long memberId, Instant periodEnd) {
        Member member = lockLocalAccount(memberId);
        requireTestOrder(memberId, periodEnd);
        testOrders.endRenewal(memberId);
        return describe(member);
    }

    @Transactional
    public Plan requestTestRefund(Long memberId, Instant periodEnd) {
        Member member = lockLocalAccount(memberId);
        Order order = requireTestOrder(memberId, periodEnd);
        if (order.refund() != Refund.NONE) return describe(member);

        Instant now = Instant.now();
        boolean full = fullRefundAvailable(member, order, now);
        testOrders.recordRefund(memberId, full ? Refund.REFUNDED : Refund.REVIEW, now);
        if (full) member.setBusinessProUntil(LocalDateTime.ofInstant(now.truncatedTo(ChronoUnit.MICROS), ZoneOffset.UTC));
        return describe(member);
    }

    private Member lockLocalAccount(Long memberId) {
        if (!localCheckout()) throw new BusinessException("모의 결제 내역을 사용할 수 없어요.", HttpStatus.NOT_FOUND);
        return lockTestAccount(memberId);
    }

    private Member lockTestAccount(Long memberId) {
        Member member = members.findActiveByIdForUpdate(memberId).orElseThrow(MemberPlanService::unavailable);
        if (!testCheckoutAccount(member)) throw new BusinessException("모의 결제 내역을 사용할 수 없어요.", HttpStatus.NOT_FOUND);
        return member;
    }

    private Order requireTestOrder(Long memberId, Instant periodEnd) {
        Order order = testOrders.find(memberId).orElseThrow(() -> new BusinessException("모의 결제 내역이 없어요.", HttpStatus.NOT_FOUND));
        if (!order.periodEnd().equals(periodEnd)) {
            throw new BusinessException("이용 기간이 바뀌었어요. 요금제를 새로고침해주세요.", HttpStatus.CONFLICT);
        }
        return order;
    }

    private static Instant fullRefundUntil(Order order) {
        return order.approvedAt().plus(7, ChronoUnit.DAYS);
    }

    private static boolean fullRefundAvailable(Member member, Order order, Instant now) {
        return order.refund() == Refund.NONE && !now.isBefore(order.approvedAt()) && now.isBefore(fullRefundUntil(order))
                && now.isBefore(order.periodEnd())
                && Objects.equals(member.getBusinessProUntil(), LocalDateTime.ofInstant(order.periodEnd(), ZoneOffset.UTC));
    }

    static Instant testPeriodEnd(Instant approvedAt) {
        return approvedAt.atZone(ServiceTime.ZONE).plusMonths(1).toInstant();
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public Member ownerForRegistration(Long memberId) {
        // 같은 회원의 동시 등록은 회원 행 잠금 뒤에 한도를 읽고 저장한다.
        Member owner = members.findActiveByIdForUpdate(memberId).orElseThrow(MemberPlanService::unavailable);
        if (owner.isSuspended() || owner.isAccountProtected() || owner.getRole() == null) throw unavailable();
        if (owner.isUser()) {
            if (!owner.isTermsAgreed()) throw unavailable();
            if (!registrationMarker.isEmpty() && !Files.isRegularFile(Path.of(registrationMarker))) {
                throw new BusinessException("무료 공간 등록을 준비하고 있어요. 잠시 후 다시 시도해주세요.",
                        HttpStatus.SERVICE_UNAVAILABLE);
            }
            if (stores.countByOwnerIdAndDeletedAtIsNull(memberId) > 0) {
                throw new BusinessException("일반 회원은 무료 공간을 한 곳만 등록할 수 있어요.", HttpStatus.CONFLICT);
            }
        } else if (enabled() && owner.isBusiness()) {
            int limit = owner.hasPro(Instant.now()) ? PRO_STORE_LIMIT : FREE_STORE_LIMIT;
            if (stores.countByOwnerIdAndDeletedAtIsNull(memberId) >= limit) {
                throw new BusinessException("현재 요금제에서는 가게를 " + limit + "곳까지 등록할 수 있어요.", HttpStatus.CONFLICT);
            }
        }
        return owner;
    }

    private Plan describe(Member member) {
        boolean unlimited = member.getRole() == Role.ADMIN && !member.isSuspended();
        boolean business = unlimited || member.getRole() == Role.BUSINESS && !member.isSuspended();
        Instant now = Instant.now();
        boolean pro = member.hasPro(now);
        Instant until = member.getBusinessProUntil() == null ? null : member.getBusinessProUntil().toInstant(ZoneOffset.UTC);
        boolean testAccount = testCheckoutAccount(member);
        Order order = testAccount && localCheckout() ? testOrders.find(member.getId()).orElse(null) : null;
        String cardKey = testAccount ? testCardChannelKey() : null;
        boolean gatewayTest = cardKey != null;
        GatewayOrder gateway = gatewayTest ? testOrders.findActiveGatewayOrder(member.getId()).orElse(null) : null;
        String pendingPayment = gateway != null && gateway.dispatched() && gateway.approvedAt() == null ? gateway.merchantUid() : null;
        boolean testCheckoutAvailable = !pro && order == null && testAccount && pendingPayment == null;
        String policyVersion = gateway != null ? gateway.policyVersion() : gatewayTest ? GATEWAY_TEST_POLICY_VERSION : TEST_POLICY_VERSION;
        List<GatewayTestMethod> methods = gatewayTest ? gatewayTestMethods(cardKey) : List.of();
        boolean canReopen = pendingPayment != null && !pro && order == null && methods.contains(gateway.paymentMethod());
        Integer resumeAmount = (testCheckoutAvailable || canReopen) && gateway != null && gateway.amount() != MONTHLY_PRICE_DRAFT_WON
                ? gateway.amount() : null;
        List<GatewayTestMethod> offeredMethods = testCheckoutAvailable ? methods : List.of();
        if (canReopen) offeredMethods = List.of(gateway.paymentMethod());
        Offer offer = new Offer(MONTHLY_PRICE_DRAFT_WON, testCheckoutAvailable, testCheckoutAvailable || canReopen ? policyVersion : null,
                gatewayTest, pendingPayment, resumeAmount, offeredMethods);
        TestBilling billing = order == null ? null : new TestBilling(order.amount(), order.renew(), order.approvedAt(), order.periodEnd(),
                fullRefundUntil(order), fullRefundAvailable(member, order, now), order.refund().name());
        List<TestPayment> history = gatewayTest ? testOrders.approvedPayments(member.getId()) : List.of();
        TestPayment payment = history.isEmpty() ? null : history.getFirst();
        Integer storeLimit = unlimited ? null : business ? pro ? PRO_STORE_LIMIT : FREE_STORE_LIMIT : 0;
        return new Plan(business, pro, until, business ? stores.countByOwnerIdAndDeletedAtIsNull(member.getId()) : 0, storeLimit, unlimited, canPreviewStoreFaq(member),
                FREE_STORE_LIMIT, PRO_STORE_LIMIT, member.isPublicBadgesVisible(), MemberBadges.preferenceFor(member, now),
                MemberBadges.visibleFor(member, now), offer, billing, payment, history);
    }

    private boolean testCheckoutAccount(Member member) {
        if (member.isDeleted() || member.isSuspended() || member.isAccountProtected()) return false;
        Long testMemberId = environment.getProperty("reserve.business-plan.test-member-id", Long.class);
        if (testMemberId == null || testMemberId <= 0 || !testMemberId.equals(member.getId())) return false;
        if (!localCheckout()) return testCardChannelKey() != null;
        return member.getEmail() != null && member.getEmail().endsWith("@example.invalid")
                || (environment.getProperty("reserve.business-plan.local-card-test-enabled", Boolean.class, false)
                    && testCardChannelKey() != null);
    }

    private boolean localCheckout() {
        return environment.acceptsProfiles(TEST_CHECKOUT_PROFILE);
    }

    private void requireAvailable(Member member) {
        if (member.isDeleted() || member.isSuspended() || member.isAccountProtected()) throw unavailable();
        if (!available(member)) {
            throw new BusinessException("요금제 관리를 사용할 수 없어요.", HttpStatus.NOT_FOUND);
        }
    }

    private boolean available(Member member) {
        return enabled || testCheckoutAccount(member);
    }

    private static BusinessException unavailable() {
        return new BusinessException("이 계정으로 요청을 처리할 수 없어요.", HttpStatus.FORBIDDEN);
    }
}

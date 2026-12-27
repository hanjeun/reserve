package kr.it.reserve.search;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManager;
import kr.it.reserve.chat.entity.*;
import kr.it.reserve.feed.entity.FeedPost;
import kr.it.reserve.feed.entity.FeedProfile;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.member.entity.*;
import kr.it.reserve.promotion.entity.Promotion;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.StoreStatus;
import kr.it.reserve.waiting.entity.*;
import kr.it.reserve.waiting.error.WaitingException;
import kr.it.reserve.waiting.service.CustomerWaitingService;
import kr.it.reserve.waiting.service.WaitingService;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** 커밋된 합성 행으로 DB 필터가 결과 상한보다 먼저 적용되는지 확인한다. */
@SpringBootTest(properties = "FEED_ENABLED=true")
class SearchPersistenceTest {
    @Autowired SearchQueries queries;
    @Autowired SearchService service;
    @Autowired CustomerWaitingService waitingService;
    @Autowired WaitingService waitingStaff;
    @Autowired EntityManager em;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager manager;
    @Autowired ObjectMapper json;
    TransactionTemplate tx;
    Member owner, customer, other;
    Store store;
    String needle;
    final List<Long> members = new ArrayList<>(), stores = new ArrayList<>(), profiles = new ArrayList<>(),
            promotions = new ArrayList<>(), posts = new ArrayList<>(), reservations = new ArrayList<>(),
            waiting = new ArrayList<>(), rooms = new ArrayList<>(), messages = new ArrayList<>();

    @BeforeEach void fixture() {
        tx = new TransactionTemplate(manager); needle = "find-" + UUID.randomUUID().toString().substring(0, 8);
        tx.executeWithoutResult(status -> {
            owner = member(Role.BUSINESS); customer = member(Role.USER); other = member(Role.USER);
            store = store(owner, needle + " 가게");
        });
    }
    @AfterEach void cleanupOnlyOwnedRows() {
        tx.executeWithoutResult(status -> {
            delete("chat_message_hidden", "message_id", messages); delete("chat_message", "id", messages);
            delete("chat_room", "id", rooms); delete("waiting_entry", "waiting_entry_id", waiting);
            delete("reservation", "reservation_id", reservations); delete("feed_post", "post_id", posts);
            delete("promotion", "promotion_id", promotions); delete("feed_profile", "profile_id", profiles);
            delete("store", "store_id", stores); delete("member", "member_id", members);
        });
        for (var ids : List.of(members, stores, profiles, promotions, posts, reservations, waiting, rooms, messages)) ids.clear();
    }

    @Test void publicQueriesApplyVisibilityAndPeriodBeforeTakingTheWindow() throws Exception {
        Long[] expected = new Long[2];
        tx.executeWithoutResult(status -> {
            expected[0] = promotion(Promotion.State.PUBLISHED, Promotion.BenefitState.APPROVED, false).getId();
            promotion(Promotion.State.DRAFT, Promotion.BenefitState.APPROVED, false);
            promotion(Promotion.State.HIDDEN, Promotion.BenefitState.APPROVED, false);
            promotion(Promotion.State.DELETED, Promotion.BenefitState.APPROVED, false);
            promotion(Promotion.State.PUBLISHED, Promotion.BenefitState.PENDING, false);
            promotion(Promotion.State.PUBLISHED, Promotion.BenefitState.APPROVED, true);
            var future = promotion(Promotion.State.PUBLISHED, Promotion.BenefitState.APPROVED, false);
            future.setStartsAt(LocalDateTime.now(ZoneOffset.UTC).plusDays(1));
            FeedProfile profile = profile(owner);
            expected[1] = post(profile, false).getId();
            post(profile, true);
            post(profile, false).setVisibility(true, utc());
            post(profile, false).delete(utc());
            var inconsistentDeleted = post(profile, false); inconsistentDeleted.delete(utc()); inconsistentDeleted.setVisibility(false, utc());
            var carrier = post(profile, false); carrier.linkNews(future, "서울", utc());
            var hiddenProfile = profile(customer); hiddenProfile.withdraw(utc()); post(hiddenProfile, false);
            var hiddenStore = store(owner, needle + " 숨김"); hiddenStore.setDeletedAt(utc());
            var suspendedStore = store(owner, needle + " 정지"); suspendedStore.setStatus(StoreStatus.SUSPENDED);
            suspendedStore.setSuspendedUntil(LocalDateTime.now().plusDays(1));
            var bannedOwner = member(Role.BUSINESS); bannedOwner.ban("synthetic"); store(bannedOwner, needle + " 제재");
            var deletedOwner = member(Role.BUSINESS); deletedOwner.setDeletedAt(utc()); store(deletedOwner, needle + " 탈퇴");
        });
        var input = SearchQuery.from(needle, 5);
        assertThat(queries.stores(input))
                .extracting(SearchResponse.Item::id, SearchResponse.Item::publicId, SearchResponse.Item::path)
                .containsExactly(tuple(store.getId(), store.getPublicId(), "/store/" + store.getPublicId()));
        assertThat(queries.benefits(input)).singleElement().satisfies(result -> {
            assertThat(result.id()).isEqualTo(expected[0]);
            assertThat(java.util.UUID.fromString(result.publicId()).version()).isEqualTo(4);
            assertThat(result.path()).isEqualTo("/benefits/" + result.publicId());
        });
        assertThat(queries.feed(input)).singleElement().satisfies(result -> {
            assertThat(result.id()).isEqualTo(expected[1]);
            assertThat(java.util.UUID.fromString(result.publicId()).version()).isEqualTo(4);
            assertThat(result.path()).isEqualTo("/feed/posts/" + result.publicId());
        });
        String body = json.writeValueAsString(service.publicSearch(needle, 5));
        assertThat(body).doesNotContain("private-image-marker", "imageUrl", "senderMemberId", "email", "phone");
    }

    @Test void storeNameFindsOnlyEligiblePromotionalPostsWhenTheTitleAndBodyAreDifferent() {
        String name = needle + " 이름만 일치";
        Long expected = tx.execute(status -> {
            em.find(Store.class, store.getId()).setName(name);
            var published = promotion(Promotion.State.PUBLISHED, Promotion.BenefitState.APPROVED, false);
            promotion(Promotion.State.DRAFT, Promotion.BenefitState.APPROVED, false);
            promotion(Promotion.State.PUBLISHED, Promotion.BenefitState.PENDING, false);
            return published.getId();
        });
        assertThat(queries.benefits(SearchQuery.from(name, 5))).extracting(SearchResponse.Item::id).containsExactly(expected);
    }

    @Test void storePreviewRespectsTheOwnersBadgeVisibility() {
        var input = SearchQuery.from(needle, 5);
        assertThat(queries.stores(input)).singleElement().satisfies(item -> assertThat(item.verifiedBusiness()).isTrue());
        tx.executeWithoutResult(status -> em.find(Member.class, owner.getId()).setPublicBadgesVisible(false));
        assertThat(queries.stores(input)).singleElement().satisfies(item -> assertThat(item.verifiedBusiness()).isNull());
    }

    @Test void resultLimitAndWildcardEscapingAreAppliedByTheDatabase() {
        Long[] literal = new Long[1];
        tx.executeWithoutResult(status -> {
            for (int index = 0; index < 8; index++) store(owner, needle + " 추가 " + index);
            literal[0] = store(owner, "only-100%_!-" + needle).getId();
            store(owner, "only-100ZZ-" + needle);
        });
        assertThat(queries.stores(SearchQuery.from(needle, 5))).hasSize(6);
        var group = service.publicSearch(needle, 5).groups().getFirst();
        assertThat(group.items()).hasSize(5); assertThat(group.hasMore()).isTrue();
        assertThat(queries.stores(SearchQuery.from("100%_!", 5))).extracting(SearchResponse.Item::id).containsExactly(literal[0]);
        assertThat(queries.stores(SearchQuery.from("%' OR 1=1 --", 5))).isEmpty();
    }

    @Test void hidingOwnCancelledWaitingChangesOnlyPersonalReads() {
        var sample = Objects.requireNonNull(tx.execute(status -> {
            var cancelled = waiting(customer, true);
            var active = waiting(customer, false);
            var seated = waiting(customer, false);
            seated.changeStatus(WaitingStatus.CALLED, utc());
            seated.changeStatus(WaitingStatus.SEATED, utc());
            return List.of(cancelled, active, seated, waiting(other, true));
        }));
        Long cancelledId = sample.get(0).getId();
        var storeBoard = waitingStaff.getBoard(owner, store.getId());
        assertThat(storeBoard.entries()).anyMatch(entry -> cancelledId.equals(entry.id()));
        assertThat(waitingService.personalEntry(customer, cancelledId).entry().id()).isEqualTo(cancelledId);
        assertThatThrownBy(() -> waitingService.hideCancelled(other, cancelledId)).isInstanceOfSatisfying(WaitingException.class,
                failure -> assertThat(failure.getStatus().value()).isEqualTo(404));
        for (var entry : sample.subList(1, 3)) {
            assertThatThrownBy(() -> waitingService.hideCancelled(customer, entry.getId())).isInstanceOfSatisfying(WaitingException.class,
                    failure -> assertThat(failure.getStatus().value()).isEqualTo(409));
        }

        waitingService.hideCancelled(customer, cancelledId);
        var hiddenAt = jdbc.queryForObject("SELECT customer_hidden_at FROM waiting_entry WHERE waiting_entry_id = ?", Timestamp.class, cancelledId);
        assertThat(hiddenAt).isNotNull();
        waitingService.hideCancelled(customer, cancelledId);
        assertThat(jdbc.queryForObject("SELECT customer_hidden_at FROM waiting_entry WHERE waiting_entry_id = ?", Timestamp.class, cancelledId))
                .isEqualTo(hiddenAt);

        var mine = waitingService.mine(customer, 0, 20);
        assertThat(mine.getTotalElements()).isEqualTo(2);
        assertThat(mine.getContent()).extracting(row -> row.entry().id())
                .containsExactlyInAnyOrder(sample.get(1).getId(), sample.get(2).getId());
        assertThat(waitingService.mine(customer, 0, 1, needle, "CANCELLED", "oldest").getTotalElements()).isZero();
        assertThat(queries.waiting(SearchQuery.from(needle, 5), customer.getId())).extracting(SearchResponse.Item::id)
                .containsExactlyInAnyOrder(sample.get(1).getId(), sample.get(2).getId());
        assertThatThrownBy(() -> waitingService.personalEntry(customer, cancelledId)).isInstanceOfSatisfying(WaitingException.class,
                failure -> assertThat(failure.getStatus().value()).isEqualTo(404));
        assertThat(waitingService.personalEntry(other, sample.get(3).getId()).entry().id()).isEqualTo(sample.get(3).getId());
        assertThat(waitingStaff.getBoard(owner, store.getId())).isEqualTo(storeBoard);
    }

    @Test void reservationAndWaitingSearchStayOwnedAndKeepTheExistingPersonalWindow() throws Exception {
        Long[] expected = new Long[5];
        tx.executeWithoutResult(status -> {
            expected[0] = reservation(customer, false).getId(); reservation(other, false); reservation(customer, true);
            expected[1] = waiting(customer, false).getId(); expected[2] = waiting(customer, true).getId();
            var expired = waiting(customer, true); expected[3] = expired.getId();
            em.flush(); jdbc.update("UPDATE waiting_entry SET finished_at = ? WHERE waiting_entry_id = ?",
                    Timestamp.valueOf(utc().minusDays(2)), expired.getId());
            waiting(other, false);
            var erased = waiting(customer, false); expected[4] = erased.getId(); em.flush();
            jdbc.update("UPDATE waiting_entry SET member_id = NULL WHERE waiting_entry_id = ?", erased.getId());
        });
        var input = SearchQuery.from(needle, 5);
        assertThat(queries.reservations(input, customer.getId())).extracting(SearchResponse.Item::id).containsExactly(expected[0]);
        assertThat(queries.waiting(input, customer.getId())).extracting(SearchResponse.Item::id)
                .containsExactlyInAnyOrder(expected[1], expected[2]);
        assertThat(waitingService.mine(customer, 0, 20).getContent()).extracting(row -> row.entry().id())
                .containsExactlyInAnyOrder(expected[1], expected[2]);
        assertThat(waitingService.personalEntry(customer, expected[1]).entry().id()).isEqualTo(expected[1]);
        assertThat(waitingService.personalEntry(customer, expected[2]).entry().id()).isEqualTo(expected[2]);
        assertThatThrownBy(() -> waitingService.personalEntry(other, expected[1])).isInstanceOfSatisfying(WaitingException.class,
                failure -> assertThat(failure.getStatus().value()).isEqualTo(404));
        assertThatThrownBy(() -> waitingService.personalEntry(customer, expected[3])).isInstanceOfSatisfying(WaitingException.class,
                failure -> assertThat(failure.getStatus().value()).isEqualTo(404));
        assertThatThrownBy(() -> waitingService.personalEntry(customer, expected[4])).isInstanceOfSatisfying(WaitingException.class,
                failure -> assertThat(failure.getStatus().value()).isEqualTo(404));
        String body = json.writeValueAsString(service.personalSearch(needle, 5, customer));
        assertThat(body).doesNotContain("private-contact-marker", "private-image-marker", "imageUrl", "displayName", "specialRequest");
    }

    @Test void messagesExcludeOtherParticipantsHiddenBlockedRetractedPurgedAndOldOriginals() throws Exception {
        Long[] own = new Long[3];
        tx.executeWithoutResult(status -> {
            ChatRoom room = room(customer, store, false, false, false);
            own[0] = message(room).getId();
            var individuallyHidden = message(room);
            em.persist(ChatMessageHidden.builder().message(individuallyHidden).member(customer).hiddenAt(utc()).build());
            var retracted = message(room); retracted.retract(utc(), 1);
            var purged = message(room); em.flush();
            jdbc.update("UPDATE chat_message SET purged_at = ? WHERE id = ?", Timestamp.valueOf(utc()), purged.getId());
            var old = message(room); em.flush();
            jdbc.update("UPDATE chat_message SET created_at = ? WHERE id = ?", Timestamp.valueOf(LocalDateTime.now().minusDays(91)), old.getId());
            message(room(customer, store, true, false, false));
            message(room(customer, store, false, true, false));
            message(room(customer, store, false, false, true));
            message(room(other, null, false, false, false));
            own[1] = message(room(customer, null, false, false, false)).getId();
            own[2] = room.getId();
        });
        var input = SearchQuery.from(needle, 5);
        var hits = queries.messages(input, customer.getId(), false);
        assertThat(hits).extracting(SearchResponse.Item::id).containsExactlyInAnyOrder(own[0], own[1]);
        assertThat(hits).extracting(SearchResponse.Item::path).containsExactlyInAnyOrder(
                "/messages?storeId=" + store.getId(), "/messages?kind=support");
        assertThat(hits).allSatisfy(hit -> assertThat(hit.description().length()).isLessThanOrEqualTo(160));
        String body = json.writeValueAsString(hits);
        assertThat(body).doesNotContain("private-image-marker", "imageKey", "imageUrl", "senderMemberId");
        assertThat(jdbc.queryForObject("SELECT member_unread FROM chat_room WHERE id = ?", Integer.class, own[2])).isEqualTo(2);
    }

    @Test void businessMessageRightsAreCurrentOwnershipAndNeverAnAdminWideSupportSearch() {
        Long[] visible = new Long[1]; Member[] admin = new Member[1];
        tx.executeWithoutResult(status -> {
            visible[0] = message(room(customer, store, false, false, false)).getId();
            var hiddenOwner = room(other, store, false, false, false);
            hiddenOwner.setHidden(SenderRole.OWNER, true, owner.getId(), utc()); message(hiddenOwner);
            admin[0] = member(Role.ADMIN); message(room(other, null, false, false, false));
        });
        var input = SearchQuery.from(needle, 5);
        assertThat(queries.messages(input, owner.getId(), true)).extracting(SearchResponse.Item::id).containsExactly(visible[0]);
        assertThat(queries.messages(input, admin[0].getId(), true)).isEmpty();
        tx.executeWithoutResult(status -> em.find(Member.class, owner.getId()).setRole(Role.USER));
        assertThat(queries.messages(input, owner.getId(), true)).isEmpty();
    }

    @Test void erasedMembershipIsNotAnExactWaitingNavigationTargetAndReadsDoNotMutateDomains() {
        Long[] entry = new Long[1];
        tx.executeWithoutResult(status -> {
            reservation(customer, false); entry[0] = waiting(customer, false).getId();
            message(room(customer, store, false, false, false));
            promotion(Promotion.State.PUBLISHED, Promotion.BenefitState.APPROVED, false);
            post(profile(owner), false);
        });
        var before = counts();
        service.publicSearch(needle, 5); service.personalSearch(needle, 5, customer); waitingService.personalEntry(customer, entry[0]);
        assertThat(counts()).isEqualTo(before);
        tx.executeWithoutResult(status -> em.find(Member.class, customer.getId()).setDeletedAt(utc()));
        assertThatThrownBy(() -> waitingService.personalEntry(customer, entry[0])).isInstanceOfSatisfying(WaitingException.class,
                failure -> assertThat(failure.getStatus().value()).isEqualTo(404));
    }

    @Test void privateReadersRecheckDatabaseMemberStateEvenWithAnOldPrincipal() {
        tx.executeWithoutResult(status -> {
            reservation(customer, false); waiting(customer, false);
            message(room(customer, store, false, false, false));
        });
        var input = SearchQuery.from(needle, 5);
        for (int state = 0; state < 4; state++) {
            final int current = state;
            tx.executeWithoutResult(status -> {
                var viewer = em.find(Member.class, customer.getId());
                if (current == 0) viewer.suspend(LocalDateTime.now().plusDays(1), "synthetic");
                if (current == 1) viewer.suspend(LocalDateTime.now().minusDays(1), "synthetic");
                if (current == 2) viewer.ban("synthetic");
                if (current == 3) viewer.setDeletedAt(utc());
            });
            for (var hits : List.of(queries.reservations(input, customer.getId()), queries.waiting(input, customer.getId()),
                    queries.messages(input, customer.getId(), false))) {
                if (state == 1) assertThat(hits).hasSize(1); else assertThat(hits).isEmpty();
            }
        }
    }

    private List<Long> counts() {
        return List.of(jdbc.queryForObject("SELECT COUNT(*) FROM reservation", Long.class),
                jdbc.queryForObject("SELECT COUNT(*) FROM waiting_entry", Long.class),
                jdbc.queryForObject("SELECT COUNT(*) FROM chat_room", Long.class),
                jdbc.queryForObject("SELECT COALESCE(SUM(view_count),0) FROM promotion", Long.class),
                jdbc.queryForObject("SELECT COALESCE(SUM(member_unread+owner_unread+admin_unread),0) FROM chat_room", Long.class));
    }
    @Test void exactNameAndPrefixRankBeforeNewerDescriptionMatchesAtTheDatabaseLimit() {
        Long[] expected = new Long[2];
        tx.executeWithoutResult(status -> {
            expected[0] = store(owner, needle).getId(); expected[1] = store(owner, needle + " 앞부분").getId();
            for (int index = 0; index < 8; index++) { var row = store(owner, "다른 이름 " + index); row.setKeywords(needle); }
        });
        var result = queries.stores(SearchQuery.from(needle, 5));
        assertThat(result).hasSize(6); assertThat(result.get(0).id()).isEqualTo(expected[0]);
        assertThat(result.get(1).id()).isEqualTo(expected[1]);
    }
    @Test void scopedRegionsAndRelatedTermsKeepVisibilityAndOriginalMatchesFirst() {
        Long[] expected = new Long[3];
        tx.executeWithoutResult(status -> {
            var exact = store(owner, "도예"); exact.setAddress("서울특별시 강남구 테스트"); expected[0] = exact.getId();
            var prefix = store(owner, "도예 교실"); prefix.setAddress("서울 강남구 테스트"); expected[1] = prefix.getId();
            var related = store(owner, "도자기 체험"); related.setAddress("서울 강남구 테스트"); expected[2] = related.getId();
            var foreign = store(owner, "도예 타지역"); foreign.setAddress("부산 중구 테스트");
            var hidden = store(owner, "도자기 숨김"); hidden.setAddress("서울 강남구 테스트"); hidden.setDeletedAt(utc());
        });
        var query = SearchQuery.from("강남 도예", 5, new SearchFilter("stores", "도예", null, "서울 강남구"));
        assertThat(queries.stores(query)).extracting(SearchResponse.Item::id).containsExactly(expected);
    }
    @Test void scopedReservationDatesRemainOwnedAndRunOnlyTheSelectedGroup() {
        Long[] expected = new Long[1];
        tx.executeWithoutResult(status -> {
            expected[0] = reservation(customer, false).getId(); reservation(other, false);
            reservation(customer, false).setReservationDate(ServiceTime.today().plusDays(2)); reservation(customer, true);
        });
        var filter = new SearchFilter("reservations", "", ServiceTime.today().plusDays(1), "");
        var groups = service.personalSearch("내일 예약", 5, customer, filter).groups();
        assertThat(groups.get(0).items()).extracting(SearchResponse.Item::id).containsExactly(expected[0]);
        assertThat(groups.subList(1, 3)).allMatch(group -> group.items().isEmpty() && group.error() == null);
    }
    @Test void koreanMessageDayBoundariesDoNotBroadenOwnershipOrRetention() {
        Long[] expected = new Long[1]; LocalDate day = ServiceTime.today();
        LocalDateTime start = day.atStartOfDay(ServiceTime.ZONE).withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime();
        tx.executeWithoutResult(status -> {
            var own = room(customer, store, false, false, false);
            expected[0] = message(own).getId(); var before = message(own); var after = message(own);
            var foreign = message(room(other, store, false, false, false)); em.flush();
            for (Long id : List.of(expected[0], foreign.getId())) jdbc.update("UPDATE chat_message SET created_at = ? WHERE id = ?", Timestamp.valueOf(start), id);
            jdbc.update("UPDATE chat_message SET created_at = ? WHERE id = ?", Timestamp.valueOf(start.minusNanos(1000)), before.getId());
            jdbc.update("UPDATE chat_message SET created_at = ? WHERE id = ?", Timestamp.valueOf(start.plusDays(1)), after.getId());
        });
        var query = SearchQuery.from("내 메시지 오늘", 5, new SearchFilter("messages", "", day, ""));
        assertThat(queries.messages(query, customer.getId(), false)).extracting(SearchResponse.Item::id).containsExactly(expected[0]);
    }
    private Member member(Role role) {
        Member row = Member.builder().name("synthetic").email("search-" + UUID.randomUUID() + "@example.test")
                .password("synthetic").role(role).provider(AuthProvider.LOCAL).termsAgreed(true).build();
        em.persist(row); members.add(row.getId()); return row;
    }
    private Store store(Member member, String title) {
        Store row = Store.builder().owner(member).name(title).category("스튜디오").description(title)
                .address("서울 테스트").mainImageUrl("https://synthetic.invalid/private-image-marker").build();
        em.persist(row); stores.add(row.getId()); return row;
    }
    private Promotion promotion(Promotion.State state, Promotion.BenefitState approved, boolean ended) {
        Promotion row = Promotion.builder().member(owner).store(store).title(needle + " 혜택").content(needle + " 공개 혜택")
                .category(Promotion.PromotionCategory.ETC).state(state).benefitState(approved)
                .startsAt(utc().minusDays(2)).endsAt(ended ? utc().minusDays(1) : utc().plusDays(2))
                .imageUrl("https://synthetic.invalid/private-image-marker").build();
        em.persist(row); promotions.add(row.getId()); return row;
    }
    private FeedProfile profile(Member member) {
        FeedProfile row = FeedProfile.create(member, utc());
        row.update(needle, "search-" + UUID.randomUUID(), "", false, utc());
        em.persist(row); profiles.add(row.getId()); return row;
    }
    private FeedPost post(FeedProfile profile, boolean draft) {
        FeedPost row = FeedPost.create(profile, UUID.randomUUID().toString(), utc());
        row.edit(needle + " 공개 피드", "서울", null, null, draft, utc());
        em.persist(row); posts.add(row.getId()); return row;
    }
    private Reservation reservation(Member member, boolean deleted) {
        Reservation row = Reservation.builder().member(member).store(store).reservationDate(ServiceTime.today().plusDays(1))
                .reservationTime(LocalTime.NOON).guestCount(1).specialRequest(needle + " private-contact-marker")
                .reservationCode("R-" + UUID.randomUUID().toString().substring(0, 8)).build();
        if (deleted) row.setDeletedAt(utc());
        em.persist(row); reservations.add(row.getId()); return row;
    }
    private WaitingEntry waiting(Member member, boolean finished) {
        WaitingEntry row = WaitingEntry.createForCustomer(store.getId(), ServiceTime.today(), waiting.size() + 1,
                "private-contact-marker", 1, UUID.randomUUID().toString(), utc(), member.getId(), WaitingSource.REMOTE, utc().minusDays(40));
        if (finished) row.changeStatus(WaitingStatus.CANCELLED, utc());
        em.persist(row); waiting.add(row.getId()); return row;
    }
    private ChatRoom room(Member member, Store store, boolean hidden, boolean memberBlocked, boolean ownerBlocked) {
        ChatRoom row = ChatRoom.builder().member(member).type(store == null ? ChatRoom.RoomType.SUPPORT : ChatRoom.RoomType.STORE)
                .storeId(store == null ? null : store.getId()).storeNameSnapshot(store == null ? null : store.getName())
                .memberHiddenAt(hidden ? utc() : null).memberBlockedAt(memberBlocked ? utc() : null)
                .ownerBlockedAt(ownerBlocked ? utc() : null).memberUnread(2).ownerUnread(3).adminUnread(4).build();
        em.persist(row); rooms.add(row.getId()); return row;
    }
    private ChatMessage message(ChatRoom room) {
        ChatMessage row = ChatMessage.builder().room(room).senderRole(SenderRole.MEMBER).senderMemberId(room.getMember().getId())
                .content(needle + " " + "본문".repeat(170)).imageKey("encrypted/private-image-marker").build();
        em.persist(row); messages.add(row.getId()); return row;
    }
    private LocalDateTime utc() { return LocalDateTime.now(ZoneOffset.UTC); }
    private void delete(String table, String column, List<Long> ids) {
        if (!ids.isEmpty()) jdbc.update("DELETE FROM " + table + " WHERE " + column + " IN ("
                + String.join(",", Collections.nCopies(ids.size(), "?")) + ")", ids.toArray());
    }
}

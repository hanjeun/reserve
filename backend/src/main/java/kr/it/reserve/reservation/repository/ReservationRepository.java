package kr.it.reserve.reservation.repository;

import jakarta.persistence.LockModeType;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.reservation.entity.Reservation;
import kr.it.reserve.store.entity.Store;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

public interface ReservationRepository extends JpaRepository<Reservation, Long> {
    @Query("SELECT r.id FROM Reservation r WHERE r.autoCompletionEnabled = true AND r.checkedInAt IS NOT NULL "
            + "AND r.deletedAt IS NULL AND r.status IN ('CONFIRMED', 'UNCONFIRMED') AND r.usageEndsAt <= :now ORDER BY r.usageEndsAt, r.id")
    List<Long> findAutoCompletionIds(@Param("now") LocalDateTime now, Pageable pageable);

    /** 가게 행 잠금 아래에서 검사한다. 이미 약속한 유료 예약의 환불 기준을 변경하지 않는다. */
    @Query("""
            SELECT COUNT(r) > 0 FROM Reservation r
             WHERE r.store.id = :storeId
               AND ((COALESCE(r.depositAmount, 0) > 0 AND r.status IN :activeStatuses)
                 OR (r.reservationDate >= :today AND EXISTS (
                      SELECT p.id FROM Payment p WHERE p.reservation = r AND p.status = 'PAID' AND p.amount > 0)))
            """)
    boolean existsRefundPolicyObligation(@Param("storeId") Long storeId,
            @Param("activeStatuses") List<Reservation.ReservationStatus> activeStatuses, @Param("today") LocalDate today);

    /** QR 중복 스캔과 운영 상태 변경이 같은 예약을 동시에 덮어쓰지 않도록 잠근다. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM Reservation r JOIN FETCH r.store s JOIN FETCH s.owner JOIN FETCH r.member WHERE r.id = :id")
    java.util.Optional<Reservation> findByIdForUpdate(@Param("id") Long id);

    @Query("SELECT r.member.id FROM Reservation r WHERE r.id = :id")
    java.util.Optional<Long> findMemberIdById(@Param("id") Long id);

    @Query("SELECT r.store.owner.id FROM Reservation r WHERE r.id = :id")
    java.util.Optional<Long> findOwnerIdById(@Param("id") Long id);

    /** 금융 잠금은 관련 가게·회원까지 FOR UPDATE하지 않고 예약의 단일 행만 잡는다. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM Reservation r WHERE r.id = :id")
    java.util.Optional<Reservation> findByIdForPaymentUpdate(@Param("id") Long id);

    /** 리뷰와 같은 TX에서 방문을 한 번만 소비하며 RR의 이전 조회값으로 중복 작성하지 않는다. */
    @Modifying(flushAutomatically = true)
    @Query("UPDATE Reservation r SET r.reviewWritten = true WHERE r.id = :id AND r.reviewWritten = false")
    int consumeReviewVisit(@Param("id") Long id);

    /**
     * 한 예약은 한 광고에만 한 번 귀속한다.
     *
     * <p>예약 ID만으로 먼저 조회한 뒤 값을 쓰면 동시 요청 두 개가 모두 통과할 수 있다.
     * 조건과 대입을 같은 UPDATE에 두어 첫 요청만 1을 받고, 나머지는 0을 받게 한다.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            UPDATE Reservation r
               SET r.attributedAdId = :adId
             WHERE r.id = :reservationId
               AND r.member.id = :memberId
               AND r.store.id = :storeId
               AND r.attributedAdId IS NULL
               AND r.deletedAt IS NULL
               AND r.createdAt >= :createdAfter
               AND r.status IN :eligibleStatuses
            """)
    int claimAdvertisementConversion(
            @Param("reservationId") Long reservationId,
            @Param("memberId") Long memberId,
            @Param("storeId") Long storeId,
            @Param("adId") Long adId,
            @Param("createdAfter") LocalDateTime createdAfter,
            @Param("eligibleStatuses") List<Reservation.ReservationStatus> eligibleStatuses);

    /** 검색·상태를 회원의 전체 내역에 적용한 뒤 페이지를 자른다. to-one fetch만 사용한다. */
    @Query(value = """
            SELECT r FROM Reservation r JOIN FETCH r.store s LEFT JOIN FETCH s.owner JOIN FETCH r.member
             WHERE r.member = :member AND r.deletedAt IS NULL
               AND (:status IS NULL OR r.status = :status)
               AND (:keyword = ''
                    OR LOWER(s.name) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '!'
                    OR LOWER(r.reservationCode) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '!'
                    OR LOWER(r.specialRequest) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '!')
            """, countQuery = """
            SELECT COUNT(r) FROM Reservation r JOIN r.store s
             WHERE r.member = :member AND r.deletedAt IS NULL
               AND (:status IS NULL OR r.status = :status)
               AND (:keyword = ''
                    OR LOWER(s.name) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '!'
                    OR LOWER(r.reservationCode) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '!'
                    OR LOWER(r.specialRequest) LIKE LOWER(CONCAT('%', :keyword, '%')) ESCAPE '!')
            """)
    Page<Reservation> searchForMember(@Param("member") Member member, @Param("keyword") String keyword,
            @Param("status") Reservation.ReservationStatus status, Pageable pageable);

    /**
     * 특정 가게 소유자의 전체 예약 목록 조회 (최신순) - store, member fetch join으로 N+1 방지
     * ADMIN: 전체 예약, BUSINESS: 본인 가게 예약
     */
    @Query("SELECT r FROM Reservation r JOIN FETCH r.store s LEFT JOIN FETCH s.owner JOIN FETCH r.member WHERE s.owner = :owner AND s.personalRegistration = false AND r.deletedAt IS NULL ORDER BY r.createdAt DESC")
    List<Reservation> findByStoreOwnerOrderByCreatedAtDesc(@Param("owner") Member owner);

    /**
     * BUSINESS 전용: 본인 가게 예약 목록 조회 (최신순, 페이지네이션)
     * countQuery 분리로 fetch join + Page 조합 시 발생하는 count 쿼리 오류 방지
     */
    @Query(value = "SELECT r FROM Reservation r JOIN FETCH r.store s LEFT JOIN FETCH s.owner JOIN FETCH r.member WHERE s.owner = :owner AND s.personalRegistration = false AND r.deletedAt IS NULL ORDER BY r.createdAt DESC",
           countQuery = "SELECT COUNT(r) FROM Reservation r JOIN r.store s WHERE s.owner = :owner AND s.personalRegistration = false AND r.deletedAt IS NULL")
    Page<Reservation> findByStoreOwnerOrderByCreatedAtDesc(@Param("owner") Member owner, Pageable pageable);

    /**
     * ADMIN 전용: 전체 예약 목록 조회 (최신순, 페이지네이션) - store, member fetch join으로 N+1 방지
     * 소프트 삭제된 예약은 휴지통 탭에서 관리
     */
    @Query("SELECT r FROM Reservation r JOIN FETCH r.store s LEFT JOIN FETCH s.owner JOIN FETCH r.member WHERE r.deletedAt IS NULL ORDER BY r.createdAt DESC")
    Page<Reservation> findAllWithStoreAndMemberPaged(Pageable pageable);

    /** 관리자 예약 목록: 검색·상태를 전체 집합에 적용한 뒤 페이지를 자른다. */
    @Query(value = """
            SELECT r FROM Reservation r
              JOIN FETCH r.store s
              LEFT JOIN FETCH s.owner
              JOIN FETCH r.member m
             WHERE r.deletedAt IS NULL
               AND (:status IS NULL OR r.status = :status)
               AND (:storeId IS NULL OR s.id = :storeId)
               AND (:keyword = ''
                    OR LOWER(s.name) LIKE LOWER(CONCAT('%', :keyword, '%'))
                    OR LOWER(r.reservationCode) LIKE LOWER(CONCAT('%', :keyword, '%'))
                    OR ((r.usageEndsAt > :#{T(kr.it.reserve.reservation.retention.ReservationPrivacyPolicy).searchCutoff()}
                         OR r.usageEndsAt IS NULL AND r.reservationDate > :#{T(kr.it.reserve.reservation.retention.ReservationPrivacyPolicy).legacySearchCutoff()})
                        AND (LOWER(m.name) LIKE LOWER(CONCAT('%', :keyword, '%'))
                             OR LOWER(m.email) LIKE LOWER(CONCAT('%', :keyword, '%'))
                             OR LOWER(r.specialRequest) LIKE LOWER(CONCAT('%', :keyword, '%')))))
            """,
            countQuery = """
            SELECT COUNT(r) FROM Reservation r
              JOIN r.store s
              JOIN r.member m
             WHERE r.deletedAt IS NULL
               AND (:status IS NULL OR r.status = :status)
               AND (:storeId IS NULL OR s.id = :storeId)
               AND (:keyword = ''
                    OR LOWER(s.name) LIKE LOWER(CONCAT('%', :keyword, '%'))
                    OR LOWER(r.reservationCode) LIKE LOWER(CONCAT('%', :keyword, '%'))
                    OR ((r.usageEndsAt > :#{T(kr.it.reserve.reservation.retention.ReservationPrivacyPolicy).searchCutoff()}
                         OR r.usageEndsAt IS NULL AND r.reservationDate > :#{T(kr.it.reserve.reservation.retention.ReservationPrivacyPolicy).legacySearchCutoff()})
                        AND (LOWER(m.name) LIKE LOWER(CONCAT('%', :keyword, '%'))
                             OR LOWER(m.email) LIKE LOWER(CONCAT('%', :keyword, '%'))
                             OR LOWER(r.specialRequest) LIKE LOWER(CONCAT('%', :keyword, '%')))))
            """)
    Page<Reservation> searchForAdmin(
            @Param("keyword") String keyword,
            @Param("status") Reservation.ReservationStatus status,
            @Param("storeId") Long storeId,
            Pageable pageable);

    /** 사업자 예약 목록에도 같은 검색 계약을 적용하되 소유 가게 경계를 쿼리에서 강제한다. */
    @Query(value = """
            SELECT r FROM Reservation r
              JOIN FETCH r.store s
              LEFT JOIN FETCH s.owner
              JOIN FETCH r.member m
             WHERE s.owner = :owner AND s.personalRegistration = false
               AND r.deletedAt IS NULL
               AND (:status IS NULL OR r.status = :status)
               AND (:storeId IS NULL OR s.id = :storeId)
               AND (:keyword = ''
                    OR LOWER(s.name) LIKE LOWER(CONCAT('%', :keyword, '%'))
                    OR LOWER(r.reservationCode) LIKE LOWER(CONCAT('%', :keyword, '%'))
                    OR ((r.usageEndsAt > :#{T(kr.it.reserve.reservation.retention.ReservationPrivacyPolicy).searchCutoff()}
                         OR r.usageEndsAt IS NULL AND r.reservationDate > :#{T(kr.it.reserve.reservation.retention.ReservationPrivacyPolicy).legacySearchCutoff()})
                        AND (LOWER(m.name) LIKE LOWER(CONCAT('%', :keyword, '%'))
                             OR LOWER(m.email) LIKE LOWER(CONCAT('%', :keyword, '%'))
                             OR LOWER(r.specialRequest) LIKE LOWER(CONCAT('%', :keyword, '%')))))
            """,
            countQuery = """
            SELECT COUNT(r) FROM Reservation r
              JOIN r.store s
              JOIN r.member m
             WHERE s.owner = :owner AND s.personalRegistration = false
               AND r.deletedAt IS NULL
               AND (:status IS NULL OR r.status = :status)
               AND (:storeId IS NULL OR s.id = :storeId)
               AND (:keyword = ''
                    OR LOWER(s.name) LIKE LOWER(CONCAT('%', :keyword, '%'))
                    OR LOWER(r.reservationCode) LIKE LOWER(CONCAT('%', :keyword, '%'))
                    OR ((r.usageEndsAt > :#{T(kr.it.reserve.reservation.retention.ReservationPrivacyPolicy).searchCutoff()}
                         OR r.usageEndsAt IS NULL AND r.reservationDate > :#{T(kr.it.reserve.reservation.retention.ReservationPrivacyPolicy).legacySearchCutoff()})
                        AND (LOWER(m.name) LIKE LOWER(CONCAT('%', :keyword, '%'))
                             OR LOWER(m.email) LIKE LOWER(CONCAT('%', :keyword, '%'))
                             OR LOWER(r.specialRequest) LIKE LOWER(CONCAT('%', :keyword, '%')))))
            """)
    Page<Reservation> searchForStoreOwner(
            @Param("owner") Member owner,
            @Param("keyword") String keyword,
            @Param("status") Reservation.ReservationStatus status,
            @Param("storeId") Long storeId,
            Pageable pageable);

    @Query("SELECT r.status, COUNT(r) FROM Reservation r WHERE r.deletedAt IS NULL GROUP BY r.status")
    List<Object[]> countAdminReservationsGroupedByStatus();

    @Query("""
            SELECT r.status, COUNT(r) FROM Reservation r
              JOIN r.store s
             WHERE s.owner = :owner AND s.personalRegistration = false AND r.deletedAt IS NULL
             GROUP BY r.status
            """)
    List<Object[]> countOwnerReservationsGroupedByStatus(@Param("owner") Member owner);

    /**
     * 가게 상세 페이지 리뷰 작성 가능 여부 판단용: 해당 회원이 이 가게에서 가장 최근에 COMPLETED된 예약 1건 조회
     * (StoreDetail 진입 시 내 전체 예약을 불러와 클라이언트에서 필터링하던 것을 서버 필터로 대체)
     */
    @Query("""
            SELECT r FROM Reservation r WHERE r.member.id = :memberId AND r.store.id = :storeId
              AND r.status = :status AND r.deletedAt IS NULL AND r.reviewWritten = false
              AND NOT EXISTS (SELECT rv.id FROM Review rv WHERE rv.reservation.id = r.id)
            ORDER BY r.reservationDate DESC, r.reservationTime DESC, r.id DESC
            """)
    List<Reservation> findReviewableVisits(Long memberId, Long storeId, Reservation.ReservationStatus status, Pageable limit);

    /**
     * 특정 가게의 예약 내역 조회 (최신순) - member fetch join으로 N+1 방지
     */
    @Query("SELECT r FROM Reservation r JOIN FETCH r.member WHERE r.store = :store ORDER BY r.createdAt DESC")
    List<Reservation> findByStoreOrderByCreatedAtDesc(@Param("store") Store store);

    /**
     * 회원의 COMPLETED 예약 ID 목록에 해당하는 리뷰 ID를 한 번에 조회
     * (getMyReservations N+1 방지: COMPLETED 예약마다 review SELECT 대신 IN 쿼리 1번)
     * 숨김 리뷰도 작성 이력에 포함하고 조회할 수 있는 리뷰의 ID만 반환한다.
     */
    @Query("""
            SELECT rv.reservation.id, CASE WHEN rv.deletedAt IS NULL AND rv.moderationHidden = false THEN rv.id ELSE NULL END
            FROM Review rv WHERE rv.reservation.id IN :reservationIds
            """)
    List<Object[]> findReviewIdsByReservationIds(@Param("reservationIds") List<Long> reservationIds);

    /** 거래 상태는 보존하되 자유 입력 요청사항에 남을 수 있는 개인정보는 탈퇴 시 제거한다. */
    @Modifying(clearAutomatically = true)
    @Query("UPDATE Reservation r SET r.specialRequest = NULL WHERE r.member.id = :memberId")
    int clearSpecialRequestsByMemberId(@Param("memberId") Long memberId);

    /**
     * 가게별 예약 목록 조회 (페이징)
     */
    Page<Reservation> findByStoreOrderByReservationDateDescReservationTimeDesc(Store store, Pageable pageable);

    /**
     * 동시간대 활성 예약의 인원 합계 조회 (PENDING + CONFIRMED)
     * maxCapacityPerSlot 기반 자리 여부 체크에 사용
     */
    @Query("SELECT COALESCE(SUM(r.guestCount), 0) FROM Reservation r WHERE r.store.id = :storeId AND r.reservationDate = :date AND r.reservationTime = :time AND r.status IN ('PENDING', 'CONFIRMED')")
    int sumActiveGuestsBySlot(
            @Param("storeId") Long storeId,
            @Param("date") java.time.LocalDate date,
            @Param("time") java.time.LocalTime time
    );

    /**
     * 동시간대 활성 예약 인원 합계 조회 — 특정 예약 1건은 제외한다.
     * 예약 "수정" 시 자기 자신이 이미 그 슬롯의 인원에 포함돼 있어(수정 전 값 기준) 남은 자리 계산에서
     * 자신을 빼지 않으면 인원을 안 늘려도 "마감"으로 잘못 판정될 수 있으므로, excludeReservationId로 자신을 제외한다.
     */
    @Query("SELECT COALESCE(SUM(r.guestCount), 0) FROM Reservation r WHERE r.store.id = :storeId AND r.reservationDate = :date AND r.reservationTime = :time AND r.status IN ('PENDING', 'CONFIRMED') AND r.id <> :excludeReservationId")
    int sumActiveGuestsBySlotExcluding(
            @Param("storeId") Long storeId,
            @Param("date") java.time.LocalDate date,
            @Param("time") java.time.LocalTime time,
            @Param("excludeReservationId") Long excludeReservationId
    );

    /**
     * 날짜별 시간대 선택 UI용: 해당 날짜의 시간대별 활성 예약(PENDING/CONFIRMED) 인원 합계를 한 번에 조회
     * (슬롯마다 sumActiveGuestsBySlot을 반복 호출하는 대신 GROUP BY로 1쿼리)
     * 반환: [reservationTime, guestCountSum] 쌍의 Object[] 리스트
     */
    @Query("SELECT r.reservationTime, SUM(r.guestCount) FROM Reservation r " +
           "WHERE r.store.id = :storeId AND r.reservationDate = :date AND r.status IN ('PENDING', 'CONFIRMED') " +
           "AND (:excludeReservationId IS NULL OR r.id <> :excludeReservationId) GROUP BY r.reservationTime")
    List<Object[]> sumActiveGuestsGroupedByTime(
            @Param("storeId") Long storeId,
            @Param("date") java.time.LocalDate date,
            @Param("excludeReservationId") Long excludeReservationId
    );

    interface PersonalSpaceCount {
        LocalTime getSlotTime();
        long getReservationCount();
        long getGuestCount();
    }

    // 방문 시각이 지나 UNCONFIRMED로 바뀐 무료 예약도 공간의 이용 현황에 남긴다.
    @Query("""
            SELECT r.reservationTime AS slotTime, COUNT(r) AS reservationCount, SUM(r.guestCount) AS guestCount
              FROM Reservation r
             WHERE r.store.id = :storeId AND r.reservationDate = :date AND r.deletedAt IS NULL
               AND r.status IN ('PENDING', 'CONFIRMED', 'UNCONFIRMED')
             GROUP BY r.reservationTime
            """)
    List<PersonalSpaceCount> countPersonalSpaceSlots(@Param("storeId") Long storeId, @Param("date") LocalDate date);

    /** 달력 한 달의 활성 인원을 날짜·시각별로 묶어 한 번에 조회한다. */
    @Query("SELECT r.reservationDate, r.reservationTime, SUM(r.guestCount) FROM Reservation r " +
           "WHERE r.store.id = :storeId AND r.reservationDate BETWEEN :from AND :to " +
           "AND r.status IN ('PENDING', 'CONFIRMED') " +
           "AND (:excludeReservationId IS NULL OR r.id <> :excludeReservationId) GROUP BY r.reservationDate, r.reservationTime")
    List<Object[]> sumActiveGuestsGroupedByDateAndTime(
            @Param("storeId") Long storeId,
            @Param("from") java.time.LocalDate from,
            @Param("to") java.time.LocalDate to,
            @Param("excludeReservationId") Long excludeReservationId
    );

    /**
     * 가게별 예약자 이름으로 검색
     */
    @Query("SELECT r FROM Reservation r WHERE r.store = :store AND r.member.name LIKE %:keyword% ORDER BY r.reservationDate DESC, r.reservationTime DESC")
    Page<Reservation> searchByMemberName(@Param("store") Store store, @Param("keyword") String keyword, Pageable pageable);

    /**
     * 가게별 예약자 이메일로 검색
     */
    @Query("SELECT r FROM Reservation r WHERE r.store = :store AND r.member.email LIKE %:keyword% ORDER BY r.reservationDate DESC, r.reservationTime DESC")
    Page<Reservation> searchByMemberEmail(@Param("store") Store store, @Param("keyword") String keyword, Pageable pageable);

    /**
     * 가게별 예약 날짜로 검색
     */
    @Query("SELECT r FROM Reservation r WHERE r.store = :store AND r.reservationDate = :date ORDER BY r.reservationTime DESC")
    Page<Reservation> searchByReservationDate(@Param("store") Store store, @Param("date") LocalDate date, Pageable pageable);

    /**
     * 가게별 예약 상태로 검색
     */
    @Query("SELECT r FROM Reservation r WHERE r.store = :store AND r.status = :status ORDER BY r.reservationDate DESC, r.reservationTime DESC")
    Page<Reservation> searchByStatus(@Param("store") Store store, @Param("status") Reservation.ReservationStatus status, Pageable pageable);

    /**
     * 가게별 복합 검색 (이름 또는 이메일)
     */
    @Query("SELECT r FROM Reservation r WHERE r.store = :store AND (r.member.name LIKE %:keyword% OR r.member.email LIKE %:keyword%) ORDER BY r.reservationDate DESC, r.reservationTime DESC")
    Page<Reservation> searchByKeyword(@Param("store") Store store, @Param("keyword") String keyword, Pageable pageable);

    /**
     * 가게별 복합 검색 (키워드 + 상태)
     */
    @Query("SELECT r FROM Reservation r WHERE r.store = :store AND r.status = :status AND (r.member.name LIKE %:keyword% OR r.member.email LIKE %:keyword%) ORDER BY r.reservationDate DESC, r.reservationTime DESC")
    Page<Reservation> searchByKeywordAndStatus(@Param("store") Store store, @Param("keyword") String keyword, @Param("status") Reservation.ReservationStatus status, Pageable pageable);

    /**
     * 가게별 복합 검색 (날짜 범위)
     */
    @Query("SELECT r FROM Reservation r WHERE r.store = :store AND r.reservationDate BETWEEN :startDate AND :endDate ORDER BY r.reservationDate DESC, r.reservationTime DESC")
    Page<Reservation> searchByDateRange(@Param("store") Store store, @Param("startDate") LocalDate startDate, @Param("endDate") LocalDate endDate, Pageable pageable);

    /**
     * 가게별 복합 검색 (키워드 + 날짜 범위)
     */
    @Query("SELECT r FROM Reservation r WHERE r.store = :store AND r.reservationDate BETWEEN :startDate AND :endDate AND (r.member.name LIKE %:keyword% OR r.member.email LIKE %:keyword%) ORDER BY r.reservationDate DESC, r.reservationTime DESC")
    Page<Reservation> searchByKeywordAndDateRange(@Param("store") Store store, @Param("keyword") String keyword, @Param("startDate") LocalDate startDate, @Param("endDate") LocalDate endDate, Pageable pageable);

    /**
     * 중복 예약 방지: 같은 회원이 같은 가게+날짜에 이미 활성 예약(PENDING/CONFIRMED)이 있는지 확인
     */
    @Query("SELECT COUNT(r) > 0 FROM Reservation r WHERE r.member.id = :memberId AND r.store.id = :storeId AND r.reservationDate = :date AND r.status IN ('PENDING', 'CONFIRMED')")
    boolean existsActiveReservationByMemberAndStoreAndDate(
            @Param("memberId") Long memberId,
            @Param("storeId") Long storeId,
            @Param("date") LocalDate date
    );

    /**
     * 중복 예약 방지(수정용): 특정 예약 1건을 제외하고 같은 회원+가게+날짜에 활성 예약이 있는지 확인.
     * 예약 수정 시 자기 자신이 걸려 "이미 예약 존재"로 잘못 막히는 것을 방지한다.
     */
    @Query("SELECT COUNT(r) > 0 FROM Reservation r WHERE r.member.id = :memberId AND r.store.id = :storeId AND r.reservationDate = :date AND r.status IN ('PENDING', 'CONFIRMED') AND r.id <> :excludeReservationId")
    boolean existsActiveReservationByMemberAndStoreAndDateExcluding(
            @Param("memberId") Long memberId,
            @Param("storeId") Long storeId,
            @Param("date") LocalDate date,
            @Param("excludeReservationId") Long excludeReservationId
    );

    /**
     * 가게 삭제 전 활성 예약(PENDING/CONFIRMED) 건수 조회
     */
    @Query("SELECT COUNT(r) FROM Reservation r WHERE r.store.id = :storeId AND r.status IN ('PENDING', 'CONFIRMED')")
    int countActiveReservationsByStoreId(@Param("storeId") Long storeId);

    // ReservationRemovalPolicy와 같은 기준으로 무료 개인 공간의 이용 종료만 의무에서 제외한다.
    String LIFECYCLE_BLOCKING = """
            r.deletedAt IS NULL AND (r.status IN ('PENDING', 'CONFIRMED')
              OR (r.status = 'UNCONFIRMED' AND (
                   r.store.personalRegistration = false
                   OR COALESCE(r.autoCompletionEnabled, false) = false
                   OR COALESCE(r.depositPaid, true) = true OR COALESCE(r.depositAmount, -1) <> 0
                   OR r.usageEndsAt IS NULL OR r.usageEndsAt > :#{T(kr.it.reserve.global.common.ServiceTime).now()})))
            """;

    @Query("SELECT COUNT(r) FROM Reservation r WHERE r.store.id = :storeId AND " + LIFECYCLE_BLOCKING)
    int countLifecycleBlockingByStoreId(@Param("storeId") Long storeId);

    @Query("SELECT COUNT(r) FROM Reservation r WHERE r.member.id = :memberId AND " + LIFECYCLE_BLOCKING)
    int countLifecycleBlockingByMemberId(@Param("memberId") Long memberId);

    /** 만료 후보 ID를 제한 조회하며 최종 결제·만료 조건은 처리자가 잠금 아래 다시 확인한다. */
    // 나중 결제를 허용한 가게는 미결제 만료 대상에서 제외한다.
    @Query("SELECT r.id FROM Reservation r JOIN r.store s "
         + "WHERE r.status = 'PENDING' AND r.depositAmount > 0 AND r.depositPaid = false "
         + "AND s.allowLatePayment = false "
         + "AND r.createdAt < :cutoff AND r.id > :afterId AND r.id <= :throughId "
         + "ORDER BY r.id ASC")
    List<Long> findExpiredUnpaidReservationIds(@Param("cutoff") LocalDateTime cutoff,
            @Param("afterId") long afterId, @Param("throughId") long throughId, Pageable pageable);

    /** 순회 시작 시 상한을 고정해 계속 들어오는 새 예약이 기존 후보의 재시도를 미루지 않게 한다. */
    @Query("SELECT COALESCE(MAX(r.id), 0) FROM Reservation r")
    long findMaximumReservationId();

    /** 예약 날짜·시각과 같은 한국 시간으로 비교한다. ID 순환 커서로 제한 조회해 실패한 후보 뒤의 대상도 처리한다. */
    @Query("SELECT r.id FROM Reservation r "
         + "WHERE r.deletedAt IS NULL AND r.checkedInAt IS NULL AND r.status IN ('PENDING', 'CONFIRMED') "
         + "AND (r.reservationDate < :date "
         + "     OR (r.reservationDate = :date AND r.reservationTime <= :time)) "
         + "AND r.id > :afterId AND r.id <= :throughId ORDER BY r.id ASC")
    List<Long> findElapsedActiveReservationIds(@Param("date") LocalDate date, @Param("time") LocalTime time,
            @Param("afterId") long afterId, @Param("throughId") long throughId, Pageable pageable);

    /**
     * 가게 소프트 삭제 시 PENDING 예약 자동 취소
     */
    @Modifying
    @Query("UPDATE Reservation r SET r.status = 'CANCELLED', r.rejectionReason = '가게 폐업으로 인한 자동 취소' WHERE r.store.id = :storeId AND r.status = 'PENDING' AND r.deletedAt IS NULL")
    int cancelPendingReservationsByStoreId(@Param("storeId") Long storeId);

    @Modifying
    @Query("UPDATE Reservation r SET r.deletedAt = NULL WHERE r.id = :id")
    void restoreById(Long id);

    /**
     * 표시용 예약번호 중복 방지: 생성한 코드가 이미 존재하는지 확인(unique 제약 검사 전 재생성용).
     */
    boolean existsByReservationCode(String reservationCode);

    /** 표시용 코드가 없는 예약만 보완 대상으로 조회한다. */
    List<Reservation> findByReservationCodeIsNull();

    /**
     * 사업자 통계 탭 — 기간 내 일별 예약 건수 추이 (reservationDate 기준 GROUP BY)
     * 반환: [reservationDate, count] 쌍의 Object[] 리스트
     */
    @Query("SELECT r.reservationDate, COUNT(r) FROM Reservation r " +
           "WHERE r.store.id = :storeId AND r.reservationDate BETWEEN :start AND :end AND r.deletedAt IS NULL " +
           "GROUP BY r.reservationDate")
    List<Object[]> countGroupedByDate(@Param("storeId") Long storeId, @Param("start") LocalDate start, @Param("end") LocalDate end);

    /**
     * 사업자 통계 탭 — 기간 내 상태별 건수 분포
     * 반환: [status, count] 쌍의 Object[] 리스트
     */
    @Query("SELECT r.status, COUNT(r) FROM Reservation r " +
           "WHERE r.store.id = :storeId AND r.reservationDate BETWEEN :start AND :end AND r.deletedAt IS NULL " +
           "GROUP BY r.status")
    List<Object[]> countGroupedByStatus(@Param("storeId") Long storeId, @Param("start") LocalDate start, @Param("end") LocalDate end);

    @Query("""
            SELECT r.store.id, r.status, COUNT(r) FROM Reservation r
            WHERE r.store.id IN :storeIds AND r.reservationDate BETWEEN :start AND :end AND r.deletedAt IS NULL
            GROUP BY r.store.id, r.status
            """)
    List<Object[]> countGroupedByStoreAndStatus(@Param("storeIds") List<Long> storeIds,
            @Param("start") LocalDate start, @Param("end") LocalDate end);

}

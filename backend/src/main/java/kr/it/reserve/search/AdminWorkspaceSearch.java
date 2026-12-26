package kr.it.reserve.search;

import jakarta.persistence.EntityManager;
import kr.it.reserve.global.common.ServiceTime;
import kr.it.reserve.inquiry.repository.InquiryRepository;
import kr.it.reserve.mailbox.dto.MailTime;
import kr.it.reserve.mailbox.repository.AdminSentMailRepository;
import kr.it.reserve.reservation.search.AdminReservationSearchReader;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

@Repository
@RequiredArgsConstructor
@PreAuthorize("hasRole('ADMIN')")
@Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW, timeout = 3)
public class AdminWorkspaceSearch {
    private final EntityManager em;
    private final AdminReservationSearchReader bookings;
    private static final DateTimeFormatter MAIL_DATE = DateTimeFormatter.ofPattern("yyyy.MM.dd HH:mm", Locale.ROOT)
            .withZone(ServiceTime.ZONE);

    private static final Pattern PRIVATE_SUBJECT = Pattern.compile(
            "(?iu)인증|보안|비밀번호|일회용|로그인|본인\\s*확인|임시\\s*번호|계좌|카드번호|"
            + "verification|verify|security|sign[ -]?in|log[ -]?in|password|passcode|one[ -]?time|"
            + "\\b(?:otp|mfa|2fa|pin|code|token)\\b|@|https?://|www\\.|[<>\\p{Cf}]|(?:\\p{N}[ .-]*){4}|[a-z0-9_-]{24}");
    record MailHit(Long id, LocalDateTime date, String subject) { }
    record LabelHit(Long id, String name) { }

    public List<SearchResponse.Item> received(SearchQuery query) {
        return mail(query, "receivedMail", "받은 메일", "mailbox&mailFolder=received",
                inquiryQuery(InquiryRepository.EMAIL));
    }

    public List<SearchResponse.Item> sent(SearchQuery query) {
        return mail(query, "sentMail", "보낸 메일", "mailbox&mailFolder=sent",
                "SELECT m.id, m.sentAt, m.subject FROM AdminSentMail m "
                        + AdminSentMailRepository.ADMIN_SEARCH + AdminSentMailRepository.ADMIN_SEARCH_ORDER);
    }

    public List<SearchResponse.Item> inquiries(SearchQuery query) {
        return mail(query, "adminInquiries", "문의", "inquiries", inquiryQuery(InquiryRepository.SITE));
    }

    private static String inquiryQuery(String source) {
        return "SELECT i.id, i.createdAt, i.title FROM Inquiry i LEFT JOIN i.member m "
                + InquiryRepository.VISIBLE + " AND " + source + InquiryRepository.ADMIN_MATCH + InquiryRepository.ADMIN_SEARCH_ORDER;
    }

    private List<SearchResponse.Item> mail(SearchQuery query, String key, String label, String tab, String statement) {
        return em.createQuery(statement, MailHit.class).setParameter("pattern", query.pattern())
                .setMaxResults(query.limit() + 1).getResultList().stream()
                .map(hit -> {
                    String title = subjectPreview(hit.subject(), query.exact());
                    String date = hit.date() == null ? label : MAIL_DATE.format(MailTime.toInstant(hit.date()));
                    return new SearchResponse.Item(hit.id(), key, title == null ? label + " #" + hit.id() : title,
                            title == null ? date : "#" + hit.id() + " · " + date, "/admin?tab=" + tab);
                }).toList();
    }

    // 본문·주소로만 일치한 경우와 민감한 제목은 번호로만 구분해요.
    static String subjectPreview(String subject, String term) {
        if (subject == null || term.isBlank() || !subject.toLowerCase(Locale.ROOT).contains(term)
                || PRIVATE_SUBJECT.matcher(subject).find()) return null;
        String line = SearchQuery.text(subject, 73);
        return line.codePointCount(0, line.length()) > 72 ? SearchQuery.text(line, 72) + "…" : line;
    }

    public List<SearchResponse.Item> members(SearchQuery query) {
        return em.createQuery("""
                SELECT m.id FROM Member m WHERE m.deletedAt IS NULL
                  AND (LOWER(m.name) LIKE :pattern ESCAPE '!' OR LOWER(m.email) LIKE :pattern ESCAPE '!')
                ORDER BY m.id DESC
                """, Long.class).setParameter("pattern", query.pattern()).setMaxResults(query.limit() + 1)
                .getResultList().stream().map(id -> new SearchResponse.Item(id, "adminMembers",
                        "회원 #" + id, "회원 관리에서 확인하기", "/admin?tab=members")).toList();
    }

    public List<SearchResponse.Item> stores(SearchQuery query) {
        return labels(query, "adminStores", "가게", "stores-admin", """
                SELECT s.id, s.name FROM Store s WHERE s.deletedAt IS NULL
                  AND (LOWER(s.name) LIKE :pattern ESCAPE '!' OR LOWER(s.address) LIKE :pattern ESCAPE '!'
                    OR LOWER(s.category) LIKE :pattern ESCAPE '!')
                ORDER BY s.createdAt DESC, s.id DESC
                """);
    }

    public List<SearchResponse.Item> reservations(SearchQuery query) {
        return bookings.search(query.pattern(), query.limit() + 1).stream()
                .map(hit -> new SearchResponse.Item(hit.id(), "adminReservations", SearchQuery.text(hit.storeName(), 100),
                        "예약 #" + hit.id(), "/admin?tab=reservations")).toList();
    }

    public List<SearchResponse.Item> verifications(SearchQuery query) {
        return labels(query, "verifications", "인증 신청", "all", """
                SELECT b.id, b.businessName FROM BusinessVerification b JOIN b.member m
                WHERE m.deletedAt IS NULL AND (LOWER(b.businessName) LIKE :pattern ESCAPE '!'
                    OR LOWER(m.name) LIKE :pattern ESCAPE '!' OR LOWER(m.email) LIKE :pattern ESCAPE '!'
                    OR b.businessNumber LIKE :pattern ESCAPE '!')
                ORDER BY b.createdAt DESC, b.id DESC
                """);
    }

    public List<SearchResponse.Item> ads(SearchQuery query) {
        return labels(query, "adminAds", "광고", "ads", """
                SELECT a.id, s.name FROM Advertisement a JOIN a.store s
                WHERE a.deletedAt IS NULL AND s.deletedAt IS NULL AND LOWER(s.name) LIKE :pattern ESCAPE '!'
                ORDER BY a.createdAt DESC, a.id DESC
                """);
    }

    private List<SearchResponse.Item> labels(SearchQuery query, String key, String label, String tab, String statement) {
        return em.createQuery(statement, LabelHit.class).setParameter("pattern", query.pattern())
                .setMaxResults(query.limit() + 1).getResultList().stream()
                .map(hit -> new SearchResponse.Item(hit.id(), key, SearchQuery.text(hit.name(), 100),
                        label + " #" + hit.id(), "/admin?tab=" + tab)).toList();
    }
}

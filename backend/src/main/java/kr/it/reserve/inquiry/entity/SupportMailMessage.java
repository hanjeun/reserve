package kr.it.reserve.inquiry.entity;

import jakarta.persistence.*;
import kr.it.reserve.mailbox.entity.AdminSentMail;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;

import java.time.LocalDateTime;

/** 원문은 목록과 회원 문의 응답에 포함하지 않고 관리자 상세에서만 읽는다. */
@Entity
@Table(name = "support_mail_message", indexes = {
        @Index(name = "ix_support_mail_message_ref", columnList = "message_id"),
        @Index(name = "ix_support_mail_message_page", columnList = "thread_key, event_at, id")
})
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class SupportMailMessage {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "inquiry_id", unique = true)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private Inquiry inquiry;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "sent_mail_id", unique = true)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private AdminSentMail sentMail;

    @Column(name = "thread_key", nullable = false, length = 36)
    private String threadKey;

    @Column(name = "message_id", length = 255)
    private String messageId;

    @Column(name = "references_header", length = 900)
    private String referencesHeader;

    @Column(name = "event_at", nullable = false)
    private LocalDateTime eventAt;

    @Column(columnDefinition = "MEDIUMTEXT")
    private String html;

    @Column(name = "legacy_answer", nullable = false)
    private boolean legacyAnswer;

    public SupportMailMessage(Inquiry inquiry, AdminSentMail sentMail, String threadKey, String messageId,
                              String referencesHeader, String html) {
        if ((inquiry == null) == (sentMail == null)) throw new IllegalArgumentException("Mail requires one source");
        this.inquiry = inquiry;
        this.sentMail = sentMail;
        this.threadKey = threadKey;
        this.messageId = messageId;
        this.referencesHeader = referencesHeader;
        this.eventAt = inquiry == null ? sentMail.getSentAt() : inquiry.getCreatedAt();
        this.html = html;
        this.legacyAnswer = inquiry != null && inquiry.getAnswer() != null;
    }
}

package kr.it.reserve.file.entity;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "support_mail_photo")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class SupportMailPhoto {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "inquiry_id")
    private Long inquiryId;

    @Column(name = "sent_mail_id")
    private Long sentMailId;

    @Column(nullable = false)
    private String filename;

    @Column(name = "content_type", nullable = false, length = 128)
    private String contentType;

    @Column(name = "content_id")
    private String contentId;

    @Lob
    @Column(nullable = false, columnDefinition = "MEDIUMBLOB")
    private byte[] content;

    public SupportMailPhoto(Long inquiryId, Long sentMailId, String filename, String contentType, byte[] content) {
        this(inquiryId, sentMailId, filename, contentType, null, content);
    }

    public SupportMailPhoto(Long inquiryId, Long sentMailId, String filename, String contentType, String contentId, byte[] content) {
        if ((inquiryId == null) == (sentMailId == null)) {
            throw new IllegalArgumentException("A mail photo requires exactly one parent");
        }
        this.inquiryId = inquiryId;
        this.sentMailId = sentMailId;
        this.filename = filename;
        this.contentType = contentType;
        this.contentId = contentId;
        this.content = content;
    }
}

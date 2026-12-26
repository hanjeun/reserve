package kr.it.reserve.mailbox.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.LocalDateTime;

@Entity
@Table(name = "admin_mail_delivery")
public class AdminMailDelivery {
    @Id
    @Column(name = "request_key", length = 96)
    private String requestKey;

    @Column(name = "content_sha256", nullable = false, length = 64)
    private String contentSha256;

    @Column(name = "state", nullable = false, length = 16)
    private String state;

    @Column(name = "updated_at", nullable = false)
    private LocalDateTime updatedAt;

    protected AdminMailDelivery() {}
}

package kr.it.reserve.mailbox.dto;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;

public final class MailTime {
    private MailTime() {}

    // 메일 엔티티의 LocalDateTime은 실행 중인 JVM의 시간대 기준이에요.
    public static Instant toInstant(LocalDateTime local) {
        return local == null ? null : local.atZone(ZoneId.systemDefault()).toInstant();
    }

    public static String instant(LocalDateTime local) {
        return local == null ? null : toInstant(local).toString();
    }
}

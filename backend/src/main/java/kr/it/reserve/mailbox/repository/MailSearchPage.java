package kr.it.reserve.mailbox.repository;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Slice;

import java.time.LocalDateTime;
import java.util.function.BiFunction;
import java.util.function.Function;

public final class MailSearchPage {
    private MailSearchPage() {}

    // 시각과 ID 내림차순을 유지하면 이미 지나온 본문은 다시 검색할 필요가 없어요.
    public static <T> Page<T> of(Slice<T> slice, Function<T, LocalDateTime> time, Function<T, Long> id,
                                 BiFunction<LocalDateTime, Long, Long> countOlder) {
        var rows = slice.getContent();
        var page = slice.getPageable();
        if (page.isUnpaged()) return new PageImpl<>(rows);
        long total = page.getOffset() + rows.size();
        if (slice.hasNext()) {
            T last = rows.getLast();
            total += countOlder.apply(time.apply(last), id.apply(last));
        } else if (rows.isEmpty() && page.getOffset() > 0) {
            // 범위 밖 페이지는 마지막 행이 없어 전체 건수를 별도로 확인해요.
            total = countOlder.apply(null, null);
        }
        return new PageImpl<>(rows, page, total);
    }
}

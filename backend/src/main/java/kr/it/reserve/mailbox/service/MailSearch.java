package kr.it.reserve.mailbox.service;

import kr.it.reserve.global.common.PageRequests;
import kr.it.reserve.global.error.BusinessException;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;

import java.util.Locale;

public final class MailSearch {
    private MailSearch() {}

    public static PageRequest summaryPage(int page, int size) {
        return PageRequests.bounded(page, Math.min(size, 20));
    }

    public static String pattern(String search) {
        if (search == null) return null;
        if (search.length() > 100 || search.codePoints().anyMatch(Character::isISOControl)) {
            throw new BusinessException("검색어는 제어 문자 없이 100자까지 입력해주세요.", HttpStatus.BAD_REQUEST);
        }
        String keyword = search.strip().toLowerCase(Locale.ROOT);
        if (keyword.isEmpty()) return null;
        return "%" + keyword.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
    }
}

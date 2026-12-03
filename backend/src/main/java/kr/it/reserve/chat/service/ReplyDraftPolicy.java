package kr.it.reserve.chat.service;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Pattern;

public final class ReplyDraftPolicy {
    private static final Pattern NON_WORD = Pattern.compile("[^\\p{L}\\p{N}@]+");
    private static final Pattern NEEDS_CONTEXT = Pattern.compile(
            "[\\p{Nd}@]|[제내](예약|결제|환불)|제가|저는|예약번호|(결제|환불|처리|취소|승인)상태|"
                    + "했는|했었|됐는|됐나요|됐어요|된건가|받았|안됐|안돼|오류|실패|중복|"
                    + "바꿔|해줘|해주세요|확인해|취소해|환불해|상담원|담당자와|직원연결");

    private ReplyDraftPolicy() {}

    public static boolean needsManualReview(String question) {
        String normalized = Normalizer.normalize(question, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        return NEEDS_CONTEXT.matcher(NON_WORD.matcher(normalized).replaceAll("")).find()
                || normalized.chars().filter(c -> c == '?').count() > 1;
    }
}

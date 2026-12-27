package kr.it.reserve.mailbox.dto;

public final class MailPreview {
    private static final int LENGTH = 80;
    public static final int PROBE_LENGTH = LENGTH + 1;

    private MailPreview() {}

    // 목록 조회는 말줄임표가 필요한지 판단할 한 글자만 더 읽어요.
    public static String of(String text) {
        if (text == null || text.length() <= LENGTH) return text;
        int end = text.offsetByCodePoints(0, Math.min(LENGTH, text.codePointCount(0, text.length())));
        if (Character.isHighSurrogate(text.charAt(end - 1))) end--;
        return end == text.length() ? text : text.substring(0, end) + "…";
    }
}

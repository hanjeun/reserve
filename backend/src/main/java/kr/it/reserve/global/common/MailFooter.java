package kr.it.reserve.global.common;

public final class MailFooter {
    private MailFooter() {
    }

    public static String copyright() {
        return "© " + ServiceTime.today().getYear() + " RESERVE";
    }
}

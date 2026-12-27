package kr.it.reserve.global.common;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** 시간 정밀도에 의존하지 않고, 작성자가 확인한 값과 잠근 원본을 비교해요. */
public final class EditVersion {
    private EditVersion() {}

    public static String of(Object... fields) {
        // 자유 입력에 구분자가 있어도 값의 경계와 null을 구별해요.
        var text = new StringBuilder();
        for (Object field : fields) {
            if (field == null) text.append("-1:");
            else {
                String value = field.toString();
                text.append(value.length()).append(':').append(value);
            }
        }
        try {
            var bytes = MessageDigest.getInstance("SHA-256").digest(text.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(bytes);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}

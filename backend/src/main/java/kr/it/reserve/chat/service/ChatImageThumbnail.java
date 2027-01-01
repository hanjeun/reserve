package kr.it.reserve.chat.service;

import kr.it.reserve.file.util.ImageThumbnail;
import kr.it.reserve.global.error.ChatException;
import org.springframework.http.HttpStatus;

final class ChatImageThumbnail {
    private ChatImageThumbnail() {}

    static byte[] create(byte[] original, int orientation) {
        try {
            return ImageThumbnail.createPreview(original, orientation);
        } catch (IllegalArgumentException invalid) {
            throw new ChatException("작은 사진을 만들 수 없어요.", HttpStatus.UNPROCESSABLE_ENTITY);
        }
    }
}

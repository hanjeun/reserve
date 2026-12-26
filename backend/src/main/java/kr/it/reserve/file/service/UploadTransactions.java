package kr.it.reserve.file.service;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

import java.util.function.Supplier;

/** 업로드 전 조회와 저장을 나눠 파일 처리 중 DB 연결을 점유하지 않아요. */
@Service
@RequiredArgsConstructor
public class UploadTransactions {
    private final FileDeletionOutboxService deletion;

    @Transactional(readOnly = true)
    public <T> T inspect(Supplier<T> action) {
        return action.get();
    }

    @Transactional
    public <T> T write(Supplier<T> action) {
        return action.get();
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public <T> T writeCommitted(Supplier<T> action) {
        return action.get();
    }

    public void attach(String key) {
        deletion.attachUpload(key);
    }
}

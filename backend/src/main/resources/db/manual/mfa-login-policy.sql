-- 기존 계정의 선택 상태를 유지해요. 관리자와 계정 복구 대상은 서버에서 항상 필수로 처리해요.
ALTER TABLE member ADD COLUMN login_mfa_required BOOLEAN NOT NULL DEFAULT FALSE, ALGORITHM=INSTANT;

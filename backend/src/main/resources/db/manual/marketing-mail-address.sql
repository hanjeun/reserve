-- 새 주소 소유를 확인한 뒤에만 인증 회차를 발급해요. 이전 주소나 수신 설정만으로 채우지 않아요.
ALTER TABLE member ADD COLUMN mail_address_version VARCHAR(36) NULL;

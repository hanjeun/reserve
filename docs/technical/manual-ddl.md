# 데이터베이스 구조 변경

운영 스키마는 수동 SQL과 실제 릴리스 JAR의 validate로 관리해요.

## 설정

| 환경 | 설정 |
|---|---|
| 개발 | Hibernate가 필요한 구조를 갱신하는 update |
| 운영 | 이미 준비된 구조가 앱과 맞는지 검사하는 validate |

이 저장소는 Flyway나 Liquibase를 사용하지 않아요. 운영 구조 변경은 앱 실행과 분리해 관리해요.

관리자 발송 원장은 기본 비활성이에요. 표를 준비한 뒤 `RESERVE_MAIL_DELIVERY_LEDGER_ENABLED=true`로 켜요. 관리자 새 메일은 같은 요청 키로, 문의 답변은 같은 문의 번호로 재시도해요. 헤더 없이 보내는 구버전의 새 메일은 매번 별도 요청으로 처리해요. `SENT`는 추가 발송 없이 성공을 반환해요. `SENDING`과 `UNCERTAIN`은 중복 발송을 막아요. 보낸 메일함과 공급자의 수락·전달 기록을 대조하고, 기존 요청의 미발송을 확인한 뒤에만 재발송을 승인해요. 원장 사용 중에 이전 앱으로 복구할 때도 미확정 내역을 먼저 확인해요.

## 광고성 이메일 수신동의 확인

[메일 주소 인증 회차](../../backend/src/main/resources/db/manual/marketing-mail-address.sql)는 회원 엔티티에 필요한 열이에요. 새 서버보다 먼저 `member.mail_address_version`을 추가하고 기존 행은 비워 둬요. 가입 이메일, 소셜 프로필 값, 보안 연락처가 같아도 증빙으로 소급하지 않아요. 검증한 주소로 광고를 보낼 때와 수신동의 확인에 사용해요. 주소가 바뀌거나 탈퇴하면 이전 회차를 폐기해요.

이전 서버로 되돌리기 전에는 광고와 정기 안내 접수·처리를 중단하고 미완료 요청을 대조해요. 호환 열은 보존해요. 이전 서버가 주소를 바꾼 기간은 변경 이력을 확인하고 인증 회차가 일치하지 않으면 발송을 재개하지 않아요.

계획 기록과 발송은 기본 비활성이에요. [전용 표](../../backend/src/main/resources/db/manual/marketing-consent-notice.sql)는 기존 `marketing_consent_history`를 참조해요. 구조 적용 후 `VerifyDatabaseSchema`에 `RESERVE_MAIL_CONSENT_NOTICE_ENABLED=true`를 전달하면 열·키·실행 순서 인덱스·외래 키·스토리지 엔진을 검사해요. 발송 플래그만 켤 수 없어요.

- 계획 기록에는 `RESERVE_MAIL_CONSENT_NOTICE_ADDRESS_KEY`에 별도의 안정적인 32바이트 이상 비밀값이 필요해요. 기존 주소 증거를 확인할 수 있도록 키 교체 전 계획 이관 방법을 확인해요.
- 발송에는 `RESERVE_MAIL_CONSENT_NOTICE_DISPATCH_ENABLED`와 검증된 연령·법정대리인 확인 구현, 공유 발송 제한, 발신자와 기존 메일 공급자 설정이 필요해요. 로컬 모의 전송은 루프백의 합성 주소만 사용해요.
- 중단 시 정기 안내 발송부터 꺼요. 계획 기록도 끄거나 이전 버전으로 전환할 때는 단건·일괄 광고 접수와 일괄 처리기를 먼저 멈추고 진행 중인 요청의 공급자 결과를 확인해요. 기존 이력과 표를 보존하고, 접수 당시 필요한 증빙 수준을 구분할 수 없는 구버전 광고 작업은 격리해요.
- [DB 복원](backup.md#복구-원칙) 후에도 발송은 별도로 재개해요. 중단 중 누락된 동의·철회·탈퇴, 발송 기한, 수락 및 미확정 내역을 대조하고 접수 당시의 증빙을 검증할 수 있는 처리기만 재개해요.

## 변경 기준

- 변경할 구조와 기존 데이터에 미치는 영향을 먼저 확인해요.
- 백업과 복구 버전의 호환성을 확인해요.
- 구조 변경 전용 권한을 사용하고 앱 계정의 권한은 넓히지 않아요.
- 새 앱의 구조 검사가 실패하면 원인을 확인해요. update나 root 계정으로 우회하지 않아요.
- 컬럼 삭제·자료형 변경·제약·FULLTEXT 인덱스는 특히 별도 검토가 필요해요.

## 코드 위치

| 위치 | 내용 |
|---|---|
| backend/src/main/java/kr/it/reserve | 엔티티와 저장 규칙 |
| [scripts/sql](../../scripts/sql) | 개별 구조 변경 SQL |
| [store-public-id.sql](../../scripts/sql/store-public-id.sql) | 가게의 고유 공개 UUID와 기존 행 채우기 |
| [feed-public-ids.sql](../../scripts/sql/feed-public-ids.sql) | 피드 게시물·댓글과 가게 소식의 고유 공개 UUID |
| [VerifyDatabaseSchema.java](../../scripts/java/kr/it/reserve/tools/VerifyDatabaseSchema.java) | 후보 JAR의 엔티티 구조를 읽기 전용으로 검증해요. 후보와 같은 `RESERVE_RESERVATION_SLOT_LOCK_ENABLED`, `RESERVE_SCHEDULER_LEASES_ENABLED`를 전달하면 켜진 기능의 JDBC 전용 표도 InnoDB·열·키까지 확인해요. |
| [login-methods.sql](../../backend/src/main/resources/db/manual/login-methods.sql) | 기존 회원을 보존하는 로그인 수단 관리와 검증 요청 |
| [admin-mail-delivery.sql](../../backend/src/main/resources/db/manual/admin-mail-delivery.sql) | 관리자 메일 발송 요청과 결과를 기록해요. 표와 기본키를 확인한 뒤 별도 설정으로 활성화해요. |
| [jwt-session.sql](../../backend/src/main/resources/db/manual/jwt-session.sql) | 원문 토큰을 저장하지 않는 기기별 로그인 세션 |
| [reservation-admission.sql](../../backend/src/main/resources/db/manual/reservation-admission.sql) | 같은 요청의 예약 결과를 복구하는 멱등성 기록 |
| [reservation-no-show-record.sql](../../backend/src/main/resources/db/manual/reservation-no-show-record.sql) | 같은 가게의 반복 노쇼 제한과 관리자 정정 기록 |
| [reservation-no-show-management.sql](../../backend/src/main/resources/db/manual/reservation-no-show-management.sql) | 수동 방문 확인 시각, 노쇼 복구 상태, 가게별 수동 예약 제한 |
| [reservation-cancellation-actor.sql](../../backend/src/main/resources/db/manual/reservation-cancellation-actor.sql) | 예약 취소 주체와 과거 내역의 미확인 상태 |
| [feed-comment-reply-target.sql](../../backend/src/main/resources/db/manual/feed-comment-reply-target.sql) | 댓글 답글 대상을 기록해요. 원댓글이 사라지면 참조만 비워요. |
| [system-announcements.sql](../../backend/src/main/resources/db/manual/system-announcements.sql) | 공지와 수신 상태, 사진을 저장해요. 세 표와 발송 요청의 고유 키를 확인한 뒤 RESERVE_CHAT_ANNOUNCEMENTS_ENABLED=true로 켜요. 복구할 때 기록을 유지하고 공지를 재발송하지 않아요. |
| [store-personal-registration.sql](../../backend/src/main/resources/db/manual/store-personal-registration.sql) | 일반 회원이 등록한 무료 공간을 구분해요. 기존 가게는 기본값 FALSE를 유지해요. 등록을 열기 전에 후보와 복구 버전 모두 무료 공간 소유자에게 예약자 개인정보를 공개하지 않는지 확인해요. 복구할 때도 열과 기록을 보존해요. |
| [store-booking-opening.sql](../../backend/src/main/resources/db/manual/store-booking-opening.sql) | 예약 오픈 일시와 적용할 방문일 범위 |
| [store-list-image-shape.sql](../../backend/src/main/resources/db/manual/store-list-image-shape.sql) | 가게 목록 사진의 정사각형 표시 설정. 기존 가게는 원래 비율을 사용하고, 설정을 생략한 수정은 저장값을 유지해요. |
| [reservation-notifications.sql](../../backend/src/main/resources/db/manual/reservation-notifications.sql) | 예약 알림 발송 대기·전달·회원별 읽음 기록 |
| [chat-conversation-leave.sql](../../backend/src/main/resources/db/manual/chat-conversation-leave.sql) | 채팅 나가기의 참가자별 목록 상태 |
| [chat-message-replies.sql](../../backend/src/main/resources/db/manual/chat-message-replies.sql) | 같은 방의 원본 메시지 ID를 저장하는 답장 참조. 기존 메시지는 빈 값으로 유지돼요. |
| [inquiry-inbound-email.sql](../../backend/src/main/resources/db/manual/inquiry-inbound-email.sql) | 지원 이메일 발신 주소 길이와 Resend의 수신 식별자 고유 제약 |
| [inquiry-trash.sql](../../backend/src/main/resources/db/manual/inquiry-trash.sql) | 받은 문의 휴지통 이동 시각 |
| [inquiry-ai-handoff.sql](../../backend/src/main/resources/db/manual/inquiry-ai-handoff.sql) | 동의한 AI 문의 접수의 요청 ID와 회원별 중복 차단 |
| [withdrawal-recovery.sql](../../backend/src/main/resources/db/manual/withdrawal-recovery.sql) | 탈퇴 자료 복구 신청과 만료 파기. 사용 전 제한 계정과 파기 작업을 검증해요. |
| [support-mail-photos.sql](../../backend/src/main/resources/db/manual/support-mail-photos.sql) | 받은 문의·보낸 메일의 비공개 사진과 영구 삭제 연동 |
| [support-mail-attachments.sql](../../backend/src/main/resources/db/manual/support-mail-attachments.sql) | 비공개 사진 표를 만든 뒤 파일명과 형식을 확장하고 본문 이미지 식별자를 추가해요. |
| [support-mail-thread.sql](../../backend/src/main/resources/db/manual/support-mail-thread.sql) | 문의·보낸 메일 표를 만든 뒤 대화 연결과 HTML 원문을 저장할 표를 추가해요. 기존 본문은 그대로 유지해요. |
| [admin-mail-list-indexes.sql](../../backend/src/main/resources/db/manual/admin-mail-list-indexes.sql) | 받은 문의와 보낸 메일의 기본 목록을 최신순으로 조회해요. 첫 조회 결과에서 같은 열 순서의 인덱스가 없는 표에만 적용해요. |
| [admin-mail-outbox.sql](../../backend/src/main/resources/db/manual/admin-mail-outbox.sql) | 관리자 일괄 발송을 켜기 전에 접수·개별 발송 표를 함께 준비해요. 중지·복구 시 대기·수락·확인 필요 기록을 보존하고 새 요청으로 다시 보내지 않아요. |
| [account-protection.sql](../../backend/src/main/resources/db/manual/account-protection.sql) | 계정 보호·검증된 연락처·대상별 관리자 MFA 요청 |
| [mfa-completion-settlement.sql](../../backend/src/main/resources/db/manual/mfa-completion-settlement.sql) | MFA·예약 종료 기준·방문 보증금·TEST 가상 정산 |
| [mfa-login-policy.sql](../../backend/src/main/resources/db/manual/mfa-login-policy.sql) | 회원별 로그인 추가 인증 설정을 추가해요. 설정 사용 이후에는 이 열을 검사하는 서버로만 복구해요. |
| [test-settlement-account.sql](../../backend/src/main/resources/db/manual/test-settlement-account.sql) | `mfa-completion-settlement.sql` 적용 뒤 TEST 계좌 인증과 모의 지급용 열을 준비해요. 구조를 추가해도 시험 기능은 켜지지 않아요. |
| [scheduled-job-lease.sql](../../backend/src/main/resources/db/manual/scheduled-job-lease.sql) | 여러 서버의 공통 작업 실행권. `RESERVE_SCHEDULER_LEASES_ENABLED`를 켜기 전에 적용해요. |
| [reservation-slot-guard.sql](../../backend/src/main/resources/db/manual/reservation-slot-guard.sql) | 예약 시각별 InnoDB 잠금 키. `RESERVE_RESERVATION_SLOT_LOCK_ENABLED` 활성화 전 적용하고, 해제하면 기존 가게 잠금을 사용해요. 정원은 예약 원장에서 계산해요. |
| [reservation-consent.sql](../../backend/src/main/resources/db/manual/reservation-consent.sql) | 예약 안내·동의의 버전과 거래 증거 |
| [reservation-receipt-issue.sql](../../backend/src/main/resources/db/manual/reservation-receipt-issue.sql) | 서명된 예약 확인서의 인쇄본 QR 대조 기록 |
| [reservation-retention.sql](../../backend/src/main/resources/db/manual/reservation-retention.sql) | 예약 증거의 사건별 파기 보류와 해제 이력 |
| [waiting-customer-hidden.sql](../../backend/src/main/resources/db/manual/waiting-customer-hidden.sql) | 취소된 웨이팅을 고객의 조회에서만 숨기는 시각 |
| [review-photos.sql](../../backend/src/main/resources/db/manual/review-photos.sql) | 리뷰 사진의 참조와 원본 비율 |
| [review-photo-order.sql](../../backend/src/main/resources/db/manual/review-photo-order.sql) | 리뷰 사진 표시 순서. `review-photos.sql` 적용 후 실행하며, 기존 사진은 수정 전까지 ID 순서를 유지해요. |
| [review-moderation.sql](../../backend/src/main/resources/db/manual/review-moderation.sql) | 리뷰 숨김과 가게 답변 |
| [service-report.sql](../../backend/src/main/resources/db/manual/service-report.sql) | 리뷰·예약 신고 사건과 접수·처리·이의 내역 |
| [review-interactions.sql](../../backend/src/main/resources/db/manual/review-interactions.sql) | 리뷰별 닉네임, 좋아요·댓글 저장 |
| [reservation-review-written.sql](../../backend/src/main/resources/db/manual/reservation-review-written.sql) | 예약당 리뷰 한 건을 유지하기 위한 작성 여부와 기존 리뷰 반영 |
| [unified-profile-visibility.sql](../../backend/src/main/resources/db/manual/unified-profile-visibility.sql) | 프로필 공개 범위 설정과 공개 활동 조회 |

리뷰에 별칭을 저장하기 시작한 환경의 복구 이미지도 `author_alias`에 따른 작성자 정보와 프로필 활동 공개 범위를 적용해야 해요.
기존 v11 라벨만으로는 이 계약을 확인할 수 없어요. 활성·후보·복구 이미지 모두 필수 [실제 JAR 검사](../../backend/tools/VerifyReleaseCompatibility.java)의 `review-profile-once-v1` 계약을 통과해야 해요. 예전 이미지에 라벨만 붙이는 방식은 허용하지 않아요.

리뷰를 삭제해도 예약의 작성 여부는 유지해요. 새 앱을 기동하기 전에 컬럼을 추가하고 기존 리뷰와 연결된 예약에 작성 여부를 채워요. 복구 버전도 이 값을 읽고 기록해야 해요.

새 로그인 세션을 사용하는 버전은 기존 로그인 정보를 다시 사용하지 않아요. 적용 후 한 번 다시 로그인해야 하며, 복구 이미지도 새 세션과 예약 요청 기록을 이해하는 버전이어야 해요. SQL 파일의 준비와 실제 운영 적용은 별도예요.

[읽기 전용 점검 도구](../../scripts/verify-post-deploy-readonly.sh)의 로그인·입장 스키마 추가 검사는 제한된 백업 역할로 컬럼·인덱스·외래 키와 InnoDB 계약을 확인해요. 실제 릴리스 JAR의 전체 매핑 검사도 별도로 필요해요.

예약 동의·파기 보류 표는 JDBC로 사용하므로 Hibernate validate만으로 검사되지 않아요. 기능을 켜기 전에 표·제약·제한 계정의 읽기·쓰기, 독립 복원과 호환 복구를 확인해요. `reserve.reservation-retention.enabled`와 `purge-enabled`는 기본 비활성이에요. 동의 활성화는 보유기간 기능의 활성화를 요구하며, 자동 파기는 별도 설정과 승인으로 연결해요.

v11 DDL을 준비한 뒤 `RESERVE_VERIFY_V11_SCHEMA=1`로 읽기 전용 점검 도구의 추가 검사를 실행해요. 제한된 백업 역할에서 MFA·완료·결제 확인 컬럼과 동의·파기 보류 표의 타입·인덱스·외래 키를 확인해요. 실제 릴리스 JAR의 제한 계정 validate와 앱 계정 권한 확인은 별도로 유지해요.

리뷰·프로필 DDL을 준비한 뒤에는 `RESERVE_VERIFY_REVIEW_PROFILE_SCHEMA=1`로 같은 읽기 전용 도구의 검사를 선택해요. 제한된 백업 역할과 읽기 전용 트랜잭션에서 `review.author_alias`·`feed_profile.profile_visibility`·`reservation.review_written` 타입·기본값과 기존 리뷰의 작성 이력 backfill을 확인해요. 실제 후보·복구 JAR 검사와 제한 계정 validate도 각각 필요해요. 이미 물리적으로 삭제된 과거 리뷰의 작성 이력은 이 backfill만으로 복원할 수 없어요.

예약 가림·동의·파기는 기본 비활성이에요. 검증과 활성화 승인 후 `RESERVE_RESERVATION_RETENTION_ENABLED`로 가림을 켜고, 동의는 `RESERVE_RESERVATION_CONSENT_ENABLED`와 승인된 보유기간 안내인 `RESERVE_RESERVATION_CONSENT_RECIPIENT_RETENTION`을 함께 설정해요. 자동 파기는 `RESERVE_RESERVATION_RETENTION_PURGE_ENABLED`로 별도 활성화해요. 가림이 꺼진 상태에서 동의나 파기만 켜는 배포는 거부해요.

내 웨이팅 삭제를 제공하는 앱은 기동 전에 `waiting_entry.customer_hidden_at`이 NULL을 허용하는 `DATETIME(6)`인지 확인해요. 기존 접수는 값을 채우지 않으며, 구버전은 이 컬럼을 사용하지 않아요.

계정 보호를 제공하기 전에 회원의 추가 컬럼, 복구 링크 해시 고유 제약과 MFA 요청의 대상 회원·인증 버전 컬럼을 준비해요. 기존 행의 보안 연락처는 확인 증거 없이 채우지 않아요. 보호가 시작되거나 복구 후 MFA가 필수가 된 계정이 있으면, 해당 상태를 검사하는 버전으로만 인증 기능을 되돌려요.

스키마 확인 결과와 실제 운영 적용은 구분해요.

공개 주소를 사용하는 앱을 기동하기 전에 가게·피드 게시물·댓글·가게 소식의 공개 UUID 컬럼과 고유 인덱스를 준비해요. 숫자 기본키와 외래 키는 내부 참조에 사용해요. 공개 ID 컬럼은 구버전의 쓰기 호환성을 위해 NULL을 허용해요. 구버전 쓰기가 끝나면 두 SQL을 다시 실행해 빠진 값만 채우고 각 누락 건수가 0인지 확인해요. 공개 상세 주소와 댓글 바로가기는 UUID를 사용해요. 기존 숫자 상세 주소는 404로 처리하므로 숫자 주소가 들어간 공유 링크와 현장 웨이팅 QR은 다시 발급해요.

활동별 공개 범위를 지원하는 JAR을 기동하기 전에 [profile-activity-visibility.sql](../../backend/src/main/resources/db/manual/profile-activity-visibility.sql)의 nullable 컬럼 5개를 적용하고 제한 계정으로 스키마를 확인해요. 기존 행은 저장한 전체 범위와 기존 게시물 공개 계약으로 읽어요. 항목별 범위를 저장한 뒤 복구할 때는 같은 공개 범위 정책을 이해하는 JAR을 사용해요.

개인 대화에는 [profile-direct-chat.sql](../../backend/src/main/resources/db/manual/profile-direct-chat.sql)이 필요해요. 사람 좋아요는 [profile-favorite.sql](../../backend/src/main/resources/db/manual/profile-favorite.sql)의 `profile_favorite`에 저장해요. 회원과 상대 프로필 조합은 유일하며, 계정이나 프로필이 삭제되면 연결된 좋아요도 삭제돼요.

운영에서 새 활동 범위 저장과 개인 대화 시작은 `RESERVE_PROFILE_ACTIVITY_CONTROLS_ENABLED`로 켜요. 먼저 대상과 복구 이미지가 기존 공개 범위와 `DIRECT` 참가자 권한을 읽는지 확인해요. 쓰기를 끈 뒤에도 저장된 비공개 설정과 기존 대화의 읽기 권한은 계속 적용해요.

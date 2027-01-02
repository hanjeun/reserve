# 아키텍처

## 서비스 구성

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/RESERVE_Architecture-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="../images/RESERVE_Architecture.png" />
  <img src="../images/RESERVE_Architecture.png" alt="RESERVE 아키텍처" width="100%" />
</picture>

운영 앱은 Lightsail 안의 MySQL을 사용해요. 도면 하단에는 서울 기본 VPC의 퍼블릭 서브넷 네 개와 DB 전용 사설 서브넷 두 개를 구분해 표시해요. 앱 서버에서 RDS 후보까지 사설 경로가 연결돼 있고, 운영 데이터는 아직 기존 MySQL에만 기록해요. AWS Budgets는 계정 사용 요금을 예산과 비교해 기준에 도달하면 알려줘요.

- `reserve.it.kr`와 `www.reserve.it.kr`는 서비스 소개, `app.reserve.it.kr`는 예약·계정·관리 화면을 제공해요. 세 도메인의 Route 53 A 별칭은 같은 CloudFront 배포를 가리켜요. CloudFront는 원래 요청의 호스트를 유지한 채 Lightsail의 Nginx로 HTTPS 요청을 보내요. 브라우저는 전달받은 파일로 React를 실행해요.
- `cdn.reserve.it.kr`는 S3의 공개 이미지를 전달하는 CloudFront 배포예요. 서버에서 객체를 읽고 쓰는 경로는 Spring Boot와 S3 사이에 있어요.
- 앱과 소개 사이트는 CloudFront에서 응답을 캐시하지 않아요. 연결된 AWS WAF 관리형 규칙은 일치 건수만 집계해요. [앱 앞단 프록시](#앱-앞단-프록시)에서는 원본 접근과 좌표정보의 국내 처리 조건을 확인해요.
- Lightsail에서는 평소 Nginx, Spring Boot, Redis, MySQL, Alloy, Loki, Grafana 컨테이너 7개가 실행돼요. Spring Boot는 Blue(8080)와 Green(8081) 중 한쪽만 기동해요.
- Lightsail에서는 평소 Nginx, Spring Boot, Redis, MySQL, Alloy, Loki, Grafana 컨테이너 7개가 실행돼요. Spring Boot는 Blue(8080)와 Green(8081) 중 한쪽만 기동해요.
- Nginx가 HTTPS 연결을 받고 화면 파일과 API 요청을 나눠 전달해요. 도면의 두 화살표는 API를 보낼 수 있는 두 경로예요. 교체 배포 중에는 두 앱이 함께 떠서 컨테이너가 잠시 8개가 돼요. 새 앱의 상태를 확인한 뒤 Nginx의 연결 대상을 바꾸고, 전환 검증이 끝나면 이전 앱 컨테이너를 제거해요.
- API 서버는 예약·결제·회원 권한을 확인하고 데이터를 처리해요.

## 데이터 저장

| 구성 | 역할 |
|---|---|
| MySQL | 회원·가게·예약·결제·메시지의 원본 데이터 |
| Redis | 여러 서버가 함께 쓰는 요청 제한·변경 알림 중계와 선택적 예약 입장 대기 |
| S3 | 사진·첨부파일 저장 |
| CloudFront | 공개 이미지 캐시와 앱·소개 사이트의 HTTPS 요청 전달 |

Redis 알림은 원본 데이터를 대신하지 않아요. 브라우저는 서버가 보내는 갱신 알림(SSE)을 받으면 API에서 최신 데이터를 다시 읽어요. SSE 연결 한도에 걸리면 스트림 시작 전에 본문 없는 429와 Retry-After를 반환해요. 탭으로 돌아와도 예정된 재연결 시각을 지키고 그동안 주기 조회를 사용해요.

프로필·가게 사진은 공개 이미지예요. 사업자 서류와 채팅·피드 첨부파일은 권한을 확인한 뒤 제공해요.

가게 대표 사진의 축소본 저장은 기본으로 꺼져 있어요. 새 JPEG·PNG의 두 축소본 합계가 원본보다 작을 때만 저장하고, 조회가 실패하면 원본을 사용해요. 운영에서 켜기 전에 복구 버전도 원본과 축소본을 함께 삭제하는지 확인해요.

사진 검증·피드와 리뷰 사진의 정규화·채팅 썸네일 생성은 프로세스 안의 한 처리 슬롯을 공유해요. 업로드 파일의 바이트를 읽기 전에 슬롯을 얻고, 최대 5초 안에 들어가지 못하면 429를 반환해요. 임시 이미지와 슬롯은 실패·중단 시에도 해제해요. 멀티파트 수신과 저장소 전송에는 각 요청·전송 한도를 함께 적용해요. 공개 피드·리뷰 사진 조회는 같은 IP 예산을 사용해요.

리뷰는 예약의 작성 가능 상태를 같은 트랜잭션에서 한 번 소비해요. 저장에 실패하면 소비도 롤백하고 삭제한 리뷰의 예약은 다시 작성할 수 없어요. 리뷰의 별점 변경·숨김·삭제·복원은 가게별로 직렬화하고 공개 리뷰의 평균과 개수를 같은 트랜잭션에서 갱신해요.

잠금 뒤 최신 상태가 필요한 금융·피드·인증 경로는 `CurrentLockedState`에서 같은 관리 객체와 잠금 강도를 유지해요. 정본 MySQL의 반복 읽기에서 이전 조회 스냅샷을 다시 적용하지 않도록 현재 고정된 Hibernate의 갱신 동작을 보완해요. Hibernate를 올릴 때는 MySQL의 재진입·버전·연관 결제 갱신 회귀를 함께 검증해요.

채팅 사진은 업로드 원본과 긴 변 최대 320px 썸네일을 각각 암호화해 저장해요. 대화에서는 썸네일을 먼저 받고, 확대·저장할 때 원본을 요청해요. 썸네일을 보관하지 않은 채팅 사진은 조회할 때 원본에서 만들어요. 두 파일은 같은 권한과 보유기간 규칙을 적용해요.

메신저 검색은 대화 상대·메시지·공개 가게를 구분해요. 개인 검색은 현재 회원·역할·대화 소유권을 매번 확인하고 숨김·차단·회수·보유기간을 적용해요. 관리자의 전체 대화 조회는 고객지원으로 한정해요. 검색어는 URL에 넣지 않고 읽기 전용 `POST /api/chat/search`로 전달하며 결과는 세션 메모리에서만 사용해요.

검색한 메시지는 권한을 다시 확인해 이전 대화 위치로 열어요. 이때 새 대화 생성·읽음 처리를 하지 않으며 최신 대화로 이동하면 기존 읽음·답장 흐름을 사용해요.

### 파일 업로드 한도

새 공개 사진은 브라우저에서 전송 전에, 서버에서 저장 전에 각각 위치 정보를 담을 수 있는 EXIF·XMP·주석을 제거해요. 가게·광고·프로필은 JPEG·PNG·WebP·GIF의 압축된 화면과 애니메이션을 유지하고 EXIF는 표시 방향만 다시 기록해요. 피드·리뷰·가게 소식은 방향을 반영한 첫 화면을 다시 그려 암호화해요. 방향이나 파일 구조를 안전하게 확인할 수 없으면 전송을 중단하고 재저장을 안내해요. 기존 사진과 비공개 사업자등록증 원본은 변경하지 않아요.

파일을 첨부한 요청은 저장·이미지 변환 전에 같은 회원의 원본 수와 크기를 합산해요. 24시간에 50개·100MiB, 동시 처리 2건까지 허용해요. 여러 장을 한 번에 첨부하면 각각의 파일 수와 바이트를 더하고 저장 1건으로 계산해요. 비회원 문의 사진은 신뢰된 프록시의 IP를 서버에서 해시해 별도로 제한해요.

| 대상 | 추가 한도 |
|---|---|
| 피드·가게 소식 | 분당 8개, 시간당 20개 |
| 리뷰 | 10분에 5회, 24시간에 15회 |
| 계정·피드 프로필 | 10분에 2회, 24시간에 5회 |
| 가게 사진·사업자 인증 서류 | 10분에 3회, 24시간에 10회 |

요청이 끝나면 동시 처리 자리를 반환해요. 서버가 중단되면 자리는 10분 뒤 만료되고 사용한 업로드 예산은 24시간 동안 유지돼요. 요청 본문 자체의 크기 제한은 nginx와 Spring의 기존 설정을 따라요.

### 예약 알림·파일 삭제·OAuth 연결 해제

MySQL에 작업을 저장하고 업무 트랜잭션이 커밋되면 Redis Streams에 작업 번호만 보내요. 알림·파일 삭제·연결 해제는 각각 독립된 스트림과 소비 그룹을 사용해요. 파일 경로·회원 정보·OAuth 토큰은 전송하지 않아요.

- `reserve.redis.enabled=true`와 `reserve.outbox.streams.enabled=true`가 모두 필요해요. 스케줄링이 꺼진 프리뷰에서는 실행하지 않아요. 스트림을 끄면 기존 DB 스케줄러로 처리해요.
- 소비자는 DB 잠금 또는 임대 ID로 처리 가능 여부를 다시 확인해요. 완료·재시도를 DB에 기록한 뒤에만 ACK하고, 응답이 없는 작업은 2분 뒤 회수해요. 스트림에 신호가 남지 않아도 DB에서 예약 알림은 5초마다, 파일과 연결 해제는 기본 60초마다 재조회해요.
- 외부 요청 성공과 DB 커밋 사이에 장애가 나면 같은 요청이 다시 갈 수 있어요. OAuth 해제를 확인할 수 없는 영구 오류는 검토 대상으로 보존해요.
- 키는 환경별 `reserve:local:outbox:v1:` 또는 `reserve:prod:outbox:v1:`에 `notification`, `file-deletion`, `oauth-unlink`를 붙여요. 운영에서는 `RESERVE_OUTBOX_STREAMS_ENABLED`로 세 키를 함께 제어해요. [대량 메일](messaging.md)은 `RESERVE_MAIL_BULK_ENABLED`로 `reserve:prod:mail:bulk:v1`만 따로 열어요. 두 설정의 기본값은 `false`예요.

슬롯 잠금과 전역 정리 작업의 임대는 [수동 스키마](manual-ddl.md)를 먼저 확인한 뒤 모든 앱에 같은 설정을 적용해요. 잠금 방식이 다른 작성자가 동시에 예약을 처리하지 않도록 전환 중에는 쓰기를 멈춰요. 임대 만료와 외부 응답 유실에 대비해 원장과 작업별 중복 검사는 유지해요. 브라우저 연결과 각 서버의 로컬 작업은 서버별로 실행해요.

## 로그인 세션

브라우저는 액세스·리프레시 정보를 HttpOnly 쿠키로 전송해요. 리프레시 쿠키는 두 인증 경로(`/api/auth`, `/api/v1/auth`)로 제한해요. 서명·issuer·audience·용도·기한을 검증하고 현재 회원 상태와 기기별 `login_session`을 확인해요.

DB에는 리프레시 토큰 원문 대신 해시와 재구성에 필요한 비밀이 아닌 메타데이터를 저장해요. 갱신할 때 토큰을 회전하고, 직전 세대는 60초 동안 같은 결과를 복구해요. 더 오래된 세대의 재사용은 해당 기기의 세션을 회수해요. 동시 로그인도 회원 잠금 안에서 최대 다섯 기기로 제한해요. 세션 종류별 기간은 [계정 보안](account-security.md#로그인)을 따라요.

로그아웃한 기기는 다음 인증 요청부터 거부해요. 이미 열린 SSE는 다음 전송 또는 15초 heartbeat에서 세션을 다시 확인해 종료해요. 선택적 `kid`·키 목록을 지원하지만 실제 서명 키 변경은 별도 운영 절차로 진행해요.

인기 예약의 입장 허용은 예약 확정과 달라요. 인기 예약 입장 대기는 Redis에서 순번을 관리하고 MySQL의 정원 검사와 요청별 예약 결과를 정본으로 사용해요.

## 배포

GitHub Actions가 검사와 빌드를 수행해요. Lightsail의 Blue/Green 컨테이너 중 새 버전을 준비한 뒤, Nginx가 화면과 API를 함께 전환해요. 전환에 실패하면 호환성을 확인한 이전 버전으로 돌아가요.

### 앱 앞단 프록시

`cdn.reserve.it.kr`는 공개 이미지 전용이에요. `app.reserve.it.kr`·`reserve.it.kr`·`www.reserve.it.kr`는 모두 `/api/`를 받으므로 같은 CloudFront 배포에 세 도메인을 별칭으로 등록해요. 원본 주소는 배포로 되돌아가지 않는 별도 이름을 써요. 원본을 제한하기 전에 세 도메인의 DNS와 두 HTTPS 서버의 인증서를 함께 확인해요.

[설정 생성기](../../scripts/prepare-edge.mjs)는 완성된 HTTPS 구성과 제공자 하나를 사용해요. Lightsail에서는 도메인 분리를 마친 HTTPS 구성을 입력하고 `node scripts/prepare-edge.mjs cloudfront nginx/default.conf ip-ranges.json 새경로 --lightsail`로 후보만 만들어요. CloudFront는 [원본 연결 전용 대역](https://ip-ranges.amazonaws.com/ip-ranges.json), `cloudflare`는 [Cloudflare 주소 목록](https://api.cloudflare.com/client/v4/ips)을 사용해요. 주소 목록은 공식 HTTPS 원본에서 새로 받아 변경분을 검토해요.

- CloudFront는 외부 요청의 `X-Reserve-Origin`을 서비스 전용 난수로 덮어써요. Nginx는 연결 주소와 이 헤더를 함께 검증한 뒤 헤더를 제거하고 앱으로 전달해요. Grafana는 별도 정책을 사용해요.
- 기본 검증 파일은 `/run/secrets/reserve-edge-auth.map`이에요. Lightsail의 CloudFront 구성은 기존 읽기 전용 마운트 안에서 인증서와 분리한 `/etc/letsencrypt/reserve-origin/reserve-edge-auth.map`을 사용해요. root만 읽을 수 있도록 설정하고 충분히 긴 영숫자 난수 한 개에 대소문자까지 정확히 일치할 때만 값 1을 반환해요. 파일 내용과 요청 헤더를 로그·저장소에 남기지 않아요.
- CloudFront가 HTTP를 HTTPS로 리디렉션하므로 두 HTTPS 서버에서도 원본 요청을 검증한 뒤 [HTTP-01 인증 파일](https://letsencrypt.org/docs/challenge-types/#http-01-challenge)을 기존 Certbot 경로에서 읽어요. 전환 전 세 도메인에서 `/.well-known/acme-challenge/` 아래의 검증 파일은 원문을, 없는 파일은 404를 반환하는지 확인해요.
- 행안부 좌표와 변환값은 해외 CDN·WAF 경로에 보내지 않아요. 캐시를 끄거나 같은 도메인에서 원본만 바꾸면 요청이 이미 CDN을 지나므로, 해당 자료를 다루는 통신은 국내 처리 경로를 먼저 확인해요. 방문자가 거리순 요청에 보낸 위치는 행안부 제공 자료와 구분해 검토해요.
- CloudFront는 기본 동작에 관리형 [CachingDisabled](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html), [AllViewer](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-origin-request-policies.html)와 모든 앱 메서드를 적용해요. 원본 검증값은 [원본 사용자 지정 헤더](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/add-origin-custom-headers.html)에서 덮어써요. 오류 캐시 최소 시간을 0으로 지정하고 앱의 인증 쿠키·헤더·쿼리 전달을 확인해요. [WAF 규칙](../../infra/aws/app-waf-rules.json)은 기존 정책과 우선순위·플랜을 대조해 병합할 집계 전용 예시예요. 표본을 저장하지 않아요. 차단 전에는 공유 IP와 로그인·첨부·결제 콜백의 오탐을 확인해요.
- 로그인 집계는 `/api/auth/login`과 `/api/v1/auth/login`의 끝 슬래시 유무를 포함한 네 경로만 하나의 IP별 한도로 묶어요. [정액제의 기능과 규칙 수](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html)를 확인하고 원본 직접 요청의 거부와 CDN을 거친 로그인·OAuth·SSE·업로드·결제 알림을 검증해요. 복구 시에는 원본의 직접 접속을 먼저 허용하고 세 도메인의 기존 DNS 레코드를 복원해요. CloudFront를 거치는 요청이 남아 있는 동안 검증 헤더는 계속 제거해요.
- 일반 배포는 현재의 원본 보호 방식을 유지해요. 첫 도입은 DNS·원본·전용 헤더를 별도로 전환한 뒤 저장소 변수 `RESERVE_EDGE_PROVIDER`에 `cloudfront` 또는 `cloudflare`를 지정해요. 배포 후보는 공식 주소 목록으로 생성해요. 제공자·신뢰 대역·인증 정책이 바뀌면 자동 전환을 중단하고 차이를 검토해요. 배포 후에는 원본 직접 요청의 403 응답과 CDN을 경유한 홈·릴리스 번호·정적 파일·API 응답을 확인해요.

### RDS MySQL 연결과 전환

서울 [Lightsail과 기본 VPC를 피어링](https://docs.aws.amazon.com/lightsail/latest/userguide/lightsail-how-to-set-up-vpc-peering-with-aws-resources.html)했어요. [DB 서브넷 그룹](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_VPC.WorkingWithRDSInstanceinaVPC.html)은 서로 다른 가용 영역의 사설 서브넷 두 개를 사용해요. 전용 라우팅 테이블에는 VPC 내부 경로와 피어링 경로만 있어요. DB 보안 그룹은 앱 서버 한 대의 사설 주소에서 들어오는 MySQL 연결만 허용해요. 서버 교체 시에는 사설 주소와 허용 규칙을 함께 확인해요.

전환 후보는 단일 가용 영역의 RDS for MySQL 8.4예요. 공개 접근을 차단하고 저장소 암호화, [TLS 필수 설정](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/mysql-ssl-connections.require-ssl.html), 삭제 보호와 서울 리전 내 7일 자동 백업을 사용해요. [Secrets Manager에서 관리하는 관리자 암호](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html)는 앱에서 사용하지 않아요. 사설 서브넷이 두 개여도 단일 AZ 구성에는 자동 승격할 대기 DB가 없어요.

- [전용 앱 설정](../../infra/aws/rds-client.properties)과 [Compose 오버레이](../../infra/compose/docker-compose-rds.yml)는 자동으로 활성화되지 않아요. blue와 green 정의를 먼저 병합하고 마지막에 오버레이를 읽어 승인된 색상만 시작해요. `RESERVE_RDS_HOST`에는 실제 DB 엔드포인트, `DB_APP_PASSWORD`에는 제한 계정 `reserve_app`의 암호를 넣어요. [RDS 루트 CA](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html)로 만든 PKCS12의 절대 경로와 암호는 `RESERVE_RDS_TRUST_PATH`, `RESERVE_RDS_TRUST_PASSWORD`로 주입해요. 두 색상이 함께 떠 있는 동안 연결 합계와 관리자용 여유를 확인해요.
- [독립 복원](backup.md), 제한 계정 스키마 검증, 예약·결제 상태와 미처리 아웃박스 대조 후 쓰기와 작업자를 멈추고 최종 차이를 반영해요. 한 번에 한 DB만 쓰도록 유지해요. 첫 쓰기 전에는 기존 연결로 돌아갈 수 있어요. 전환 뒤 쓰기가 있으면 다시 멈추고 변경분과 외부 전송 결과를 대조한 다음 복구해요.

## 외부 서비스

| 서비스 | 용도 |
|---|---|
| AWS Lightsail·Route 53 | 서버와 도메인 |
| S3·CloudFront | 파일 저장과 이미지 전송 |
| PortOne | 예약금·광고 결제 |
| Resend | 이메일 발송과 지원 메일 수신 |
| Google·Kakao·Naver | 소셜 로그인 |
| Grafana·Loki·Alloy·Sentry | 서버 상태와 오류 관측 |

### 주소 검색

가게 등록·수정의 기본 검색과 회원 위치 설정은 기존 `GET /api/address/search`를 사용해요. 개발 모드 또는 `VITE_JUSO_STORE_SEARCH_ENABLED=true`로 빌드한 가게 폼은 `POST /api/address/store-search`로 행정안전부 도로명주소를 검색해요. 서버에 `JUSO_ADDRESS_API_KEY`를 설정하고 도로명·지번·우편번호·건물명만 반환해요. 이 설정은 좌표 수집을 켜지 않아요. 두 경로에 같은 회원·IP별 한도를 적용해요. [제공기관 안내](https://business.juso.go.kr/jsi/jsiInquiryDetails?qaPstUnqMgno=143599&qaPstRfrncMgno=143599)에 따라 고정 건수와 집중 호출 보호를 구분해요. RESERVE는 프로세스별 공공 주소 검색 동시 4건, 좌표 조회 1건으로 제한해요. HTTP 429나 `E0007`을 받으면 해당 경로는 5초간 새 외부 요청을 받지 않아요. 이 값은 서비스 내부 기준이에요.

마이페이지에서 카카오로 찾은 위치는 `PATCH /api/member/me/location`으로 저장해요. `replaceAddress: true`이면 선택한 주소와 우편번호·상세주소를 함께 보내요. 빈 우편번호와 상세주소는 이전 값을 지워요. 좌표만 보내는 기존 요청에서는 주소를 보존해요.

가게의 도로명이나 우편번호가 바뀌면 이전 좌표를 지워요. 초안에 남은 이전 좌표 쌍과 한쪽만 있는 값은 새 위치로 사용하지 않아요. 상세주소만 수정하면 기존 좌표를 유지해요. 지도는 기존 좌표를 우선 사용해요. 좌표가 없으면 카카오 검색 결과에서 도로명·지번과 우편번호를 대조해요. 서로 다른 위치가 남으면 임의로 마커를 표시하지 않아요. 좌표가 없는 가게는 일반 목록과 주소 검색에 나오고 기본적으로 거리순에서 제외돼요.

방문자가 내 위치나 거리순을 선택하면 브라우저의 현재 위치를 요청해요. 확인할 수 없으면 계정에 저장한 위치를 사용해요. 정렬 기준은 소수 셋째 자리로 반올림하고 탭 메모리에만 보관해요. 거리순은 `POST /api/stores/distance`의 JSON 본문으로만 전송하고 응답은 캐시하지 않아요. 일반 목록 조회는 좌표 매개변수를 거부해요. 기존 링크의 좌표는 화면 진입 시 지우며, 공유·새로고침 후 위치가 없으면 평점순으로 돌아가요. 가게 주소 자료와 방문자 위치는 별개예요. 개인위치정보를 다루는 경로는 [신고 대상과 예외](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1032065391), [약관과 동의 요건](https://www.law.go.kr/LSW/lsLawLinkInfo.do?chrClsCd=010202&lsJoLnkSeq=900339999), 보유 기간과 [국외 이전 요건](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1029334743)을 따로 확인해요.

외부 AI에 보낼 질문·직전 대화·검색 문맥과 최종 요청 본문을 검사해 좌표나 지도 링크가 감지되면 전송하지 않아요. 외부 임베딩과 벡터 저장에도 위치 검사를 적용해요.

#### 좌표제공 자료

[행정안전부 보안각서](https://www.law.go.kr/LSW/flDownload.do?bylClsCd=200203&flNm=%5B%EB%B3%84%EC%A7%80+1%5D+%EC%A3%BC%EC%86%8C%EC%A0%95%EB%B3%B4+%EC%A0%9C%EA%B3%B5+%EC%9D%B8%EC%88%98+%ED%99%95%EC%9D%B8+%EB%B0%8F+%EB%B3%B4%EC%95%88%EA%B0%81%EC%84%9C&flSeq=141013407#page=1)에 따라 비공개·공개제한 시설 추가, 인터넷·모바일·내비게이션 등을 통한 좌표 표시, 자료의 국외 반출을 금지해요. 측량에 사용하지 않으며 관련 법령과 보안상 수정 요구를 따라요. 실제 조회 전에 수령 절차, 내부 정렬 용도 허용 여부, 개별 시설의 공개 가능 여부와 국내 처리 경로를 확인해요. 로그·덤프·백업·외부 관측 도구도 확인 대상이에요. 하나라도 불명확하면 사용하지 않아요.

- 거리순 시험은 기본으로 꺼져 있어요. `JUSO_COORD_API_KEY`만 설정해도 실행되지 않아요. `local` 프로필, `server.address=127.0.0.1`, 루프백 MySQL, Sentry와 HTTP·SQL 상세 로그 비활성, `reserve.juso.distance-review-confirmed=true`가 필요해요. SQL 리터럴 인라인 모드나 로컬 기본 SQL 디버그 설정에서는 조회하지 않아요. SQL 바인딩도 서버에 기록될 수 있어 MySQL 일반 로그, 느린 쿼리 로그, Performance Schema가 꺼진 격리 환경인지 읽기 전용으로 확인해요. 조회가 실패해도 격자를 폐기해요. 이 검사를 통과하려고 운영 관측 설정을 바꾸지 않아요. 검토한 가게만 로컬 설정 `reserve.juso.approved-stores[n]`에 `public-id`, `name`, `road-address`, `zip-code`로 지정해요. 최대 32곳이에요.
- [RESERVE의 클라우드 이용 문의에 대한 답변](https://business.juso.go.kr/jsi/jsiInquiryDetails?qaPstUnqMgno=149139&qaPstRfrncMgno=149139)에 따르면 해외 사업자의 국내 리전을 사용할 수 있어요. 좌표정보는 국내 서버에서만 처리·저장하고 해외 CDN 전송·경유·일시 캐시를 막아야 해요. 리전 이름만으로 판단하지 않고 API 요청과 응답, 전달망·WAF·로그·백업의 실제 처리 위치를 확인해요. 이 답변은 개별 서비스나 거리 표시 방식을 승인하지 않아요.
- [행정안전부의 거리 계산 안내](https://business.juso.go.kr/jsi/jsiInquiryDetails?qaPstUnqMgno=148931&qaPstRfrncMgno=148931)에 따라 가게 순서에만 반영해요. [해외 전달망·백업 안내](https://business.juso.go.kr/jsi/jsiInquiryDetails?qaPstUnqMgno=148864&qaPstRfrncMgno=148864)에 맞춰 좌표 원본과 변환값은 해외 전송·경유·캐시·백업에서 제외해요. 주소 검색 결과와 공공 자료로 정렬한 목록에 [출처를 표시해요](https://business.juso.go.kr/jsi/jsiInquiryDetails?qaPstUnqMgno=148894&qaPstRfrncMgno=148894).
- 서버 기동 시 공개 상태인 비개인 등록 가게의 도로명·우편번호와 건물 식별자를 대조해요. 중복 승인, 상충하는 건물, 불완전한 응답은 사용하지 않아요. 한 가게의 조회가 실패하면 그 가게의 이전 격자를 재사용하지 않아요. 검색 요청으로 외부 API를 호출하지 않아요.
- 갱신 주기와 사용 기한은 서비스 기준으로 24시간이에요. 스케줄러가 꺼져 있어도 기한이 지나거나 승인 목록·처리 조건이 달라지면 기존 결과를 쓰지 않아요. 정렬과 건수 조회 모두 가게 공개 여부와 검토한 가게명·주소·우편번호를 다시 확인해요.
- [좌표제공 검색 API](https://business.juso.go.kr/jst/jstCoordApiSearch)의 EPSG:5179 응답은 서버 메모리에서만 1m 단위로 반올림해요. 격자 반올림으로 생기는 평면 오차는 최대 약 0.71m예요. 방문자 위치의 정밀도, 투영 오차와 제공기관별 건물 기준점 차이는 별도예요. 방문자 위치는 요청 안에서만 투영하고 주소 제공기관에 전달하지 않아요. 가게 격자 중심까지의 근사 거리를 기존 가게와 같은 정렬 기준으로 환산해 페이지를 나눠요. 광고 우선순위와 동점 시 가게 ID 내림차순을 유지해요. 한 격자 안에서는 가게 간 거리 차이를 구분하지 못해요. 공공 자료의 좌표·격자·거리값은 응답, 지도, DB 저장 필드, 공유 캐시에 넣지 않아요.
- 위치 정보가 감지된 로그와 Sentry 전송은 제외해요. 브라우저는 압축 녹화 데이터도 검사하고 판독하지 못한 전송은 중단해요. Grafana 메일은 민감한 본문을 일반 안내로 바꿔요. 별도 발송되는 제목에 위치 정보가 있거나 민감한 알림에 이미지가 첨부되면 발송을 중단해요. [메일 본문 형식](https://grafana.com/docs/grafana/latest/setup-grafana/configure-grafana/#emails)은 `GF_EMAILS_CONTENT_TYPES=text/html`로 제한하고 읽기 전용 템플릿과 화면 캡처 비활성을 확인해요.
- Grafana 운영 알림은 앱의 [메일 로고](../../frontend/public/icons/reserve-mail-wordmark.png)를 공개 경로 `/icons/reserve-mail-wordmark.png`에 먼저 배포하고, 해당 주소에서 PNG가 열리는지 확인한 뒤 [알림 템플릿](../../grafana/emails/ng_alert_notification.html)을 별도로 적용해요. 모든 수신자에게 같은 URL을 사용하고 이미지가 차단되면 RESERVE 대체 텍스트를 표시해요.
- 주소·거리순·지도·로그·백업 변경 시 합성 자료로 `JusoDistanceSecurityTest`, `JusoDistanceOrderingTest`, `StoreSearchOrderingTest`, `LocationTelemetryTest`, `LogbackProfileTest`, `telemetryPrivacy.test.js`, `grafana-email-template_test.go`를 확인해요. 각서 개인정보·승인키·실제 응답을 테스트 자료로 사용하지 않아요.

### 사업자 등록정보 확인

사업자 신청 화면은 주소 검색과 같은 목록을 사용해요. 상호명 두 글자 이상을 입력하고 400ms 동안 멈추면 공정위 통신판매사업자를 검색해요. 후보가 없거나 공정위 키가 없으면 `includePlaces` 요청에 한해 기존 주소 검색의 `KAKAO_REST_API_KEY`로 카카오맵에 상호명만 보내요. 공정위 후보를 고르면 등록번호도 채워지고, 장소 후보는 상호명만 채워져요. 두 출처의 번호를 추정해 연결하지 않아요.

서버는 회원별 한도를 먼저 확인하고 같은 공개 검색의 동시 요청을 합쳐요. 성공한 응답은 인스턴스당 최대 128건을 60초간 재사용해요. 사업자 권한은 등록증을 첨부한 뒤 관리자가 심사해요. 신청 화면은 국세청에 요청하지 않아요. 기존 국세청 확인 API는 대표자명과 개업일을 저장하거나 결과를 캐시하지 않아요.

공공데이터포털의 인증키를 `NTS_API_SERVICE_KEY`와 `FTC_API_SERVICE_KEY`에 설정해요. Encoding과 Decoding 형식을 모두 사용할 수 있어요. 로컬은 기존 `~/.codex/local-data/RESERVE/local.properties`를 사용해요. 운영은 GitHub Actions의 두 시크릿을 배포 시 앱에 전달해요. 상호 검색은 회원별 분당 6회·24시간에 40회, 국세청 확인은 분당 3회·24시간에 15회로 제한해요.

### 지원 메일

관리자 새 메일과 문의 답장은 관리자당 합산 분당 4건, 시간당 20건, 최근 24시간에 50건까지 발송 요청을 받아요. 파일이 포함된 발송은 공통 첨부 한도도 적용해요. 서명된 수신 웹훅과 예약 안내에는 각 기능의 별도 관문을 사용해요.

문의와 관리자 메일은 발송과 같은 HTML 템플릿으로 미리 봐요. 첨부는 브라우저에서 확인하고 전송할 때 업로드해요. 미리보기는 공개 문의 IP별, 관리자 회원별 분당 20회로 제한해요.

Resend의 [수신 웹훅](https://resend.com/docs/dashboard/receiving/create-receiving-webhook) `email.received`를 `POST /api/inquiries/inbound/resend`로 전달해요. Svix 서명과 수신 주소를 확인한 뒤 수신 식별자별로 한 번 저장해요. 상대 주소와 `Message-ID`·`In-Reply-To`·`References`로 대화를 연결해요. 관리자 상세에서만 HTML을 격리해 표시해요. 현재 선택한 메일의 서식 보기에서 검증된 HTTPS 이미지 출처를 최대 32개까지 허용해요. [메일함](messaging.md)에서 외부 이미지 요청 범위와 열람 정보 노출 가능성을 확인할 수 있어요.

관리자 메일함과 문의 관리는 `summary=true`로 한 페이지에 최대 20건을 조회해요. 본문은 80자까지만 미리 보여주고, 한 건을 선택하면 해당 메시지를 포함한 대화와 첨부 정보를 불러와요. [메일함](messaging.md)에서 앞뒤 메시지도 이어서 확인할 수 있어요.

[메일 조회 명세](../../frontend/contracts/admin-mail.yaml)를 바꾸면 `frontend`에서 `npm run generate:mail`로 Orval의 Zod 스키마와 타입을 갱신해요. 목록과 대화는 `mailInstant`를 한국 시각으로 표시하고, 이 필드가 없는 응답은 기존 시각 필드를 사용해요.

관리자 메일은 JPG·PNG·WebP·PDF·UTF-8 TXT·CSV·DOCX·XLSX·PPTX·ZIP을 최대 6개, 합계 6MiB까지 받아요. 웹 문의는 사진 3장, 장당 2MiB까지 받아요. [메일함 DDL](manual-ddl.md)에 따라 본문과 첨부를 비공개로 저장하고 해당 메일을 영구 삭제할 때 함께 지워요.

[수신 메일 DDL](../../backend/src/main/resources/db/manual/inquiry-inbound-email.sql), [문의 휴지통 DDL](../../backend/src/main/resources/db/manual/inquiry-trash.sql), [첨부 사진 DDL](../../backend/src/main/resources/db/manual/support-mail-photos.sql)을 적용한 뒤 앱을 시작해요. 문의와 발송 사진은 비공개 테이블에 저장하고 조회마다 관리자 권한과 휴지통 상태를 확인해요. 문의나 발송 기록이 영구 삭제되면 사진도 삭제돼요.

운영 수신을 켤 때 GitHub `production`의 변수 `RESEND_INBOUND_ENABLED`를 `true`로 설정하고, `RESEND_INBOUND_ADDRESS`에 실제 지원 주소를 등록해요. 웹훅의 서명 키 `RESEND_INBOUND_WEBHOOK_SECRET`과 Resend `Full access` 키 `RESEND_INBOUND_API_KEY`는 저장소 또는 `production` 시크릿에 등록해요. 활성화한 배포에서 두 시크릿을 앱에 전달해요. 발송에는 `RESEND_API_KEY`를 사용해요. Resend의 `email.received` 이벤트는 앱 호스트의 `/api/inquiries/inbound/resend`로 보내요. 기존 지원 주소의 MX나 전달 설정은 해당 주소의 다른 메일 흐름과 함께 확인해요. [Resend 수신 설정](https://resend.com/features/inbound) · [API 키 권한](https://resend.com/changelog/new-api-key-permissions)

로컬 `local` 프로필은 `~/.codex/local-data/RESERVE/local.properties`에서 같은 네 설정을 읽어요. 실제 수신 검증에는 Resend에서 접근할 수 있는 테스트 HTTPS 웹훅 주소와 그 웹훅의 서명 키를 사용해요.

받은 문의와 보낸 메일은 관리자 휴지통에서 30일간 복구할 수 있어요. 받은 문의가 휴지통에 있는 동안 조회·회신 목록에서 숨겨지며 같은 수신 이벤트가 다시 와도 새 문의로 등록하지 않아요.

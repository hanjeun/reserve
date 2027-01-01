# 배포

RESERVE는 GitHub Actions와 Docker Blue/Green 방식으로 배포해요.

## 브랜치

| 브랜치 | 역할 |
|---|---|
| feature·fix·chore | 개별 변경 |
| dev | 변경 통합 |
| main | 운영 배포 |

dev 대상 PR은 merge commit, main 대상 릴리스 PR은 squash를 사용해요. main 릴리스 뒤에는 dev에 main의 계보를 연결해요.

## 무료 공간의 첫 운영 전환

새 공간을 구분하지 못하는 버전으로 자동 복구될 수 있는 동안에는 등록을 열지 않아요. 두 색상의 앱은 호스트의 /home/ubuntu/reserve-compat 디렉터리를 /run/reserve에 읽기 전용으로 연결해요. 운영 전환과 공개 화면 검증이 끝나고 예약자 정보를 보호하는 복구 이미지와 프론트를 확보한 뒤에만 그 디렉터리에 space-privacy-v1 일반 파일을 만들어요. 파일이 없으면 일반 회원의 새 공간 등록만 보류해요. 이미 공간이 생겼다면 등록을 중단해도 열과 기록, 개인정보 보호를 유지하는 버전으로만 복구해요.

## 배포 흐름

배포 범위를 먼저 확정해요. 개별 변경은 작업 PR에서 검토하고, 검증을 마친 변경을 `dev`에 모아요. 운영은 릴리스 PR 하나에 포함된 변경을 함께 전환해요. 머지 전에 PR의 `dev` SHA와 변경 파일을 검증한 범위와 대조해요.

[DB 전환](architecture.md#rds-mysql-연결과-전환)과 일반 배포를 분리해요. 자동 배포는 실행 중인 앱과 후보의 DB 주소·제한 계정·스키마 검증·슬롯 잠금·스케줄러 임대 설정이 일치해야 진행해요. 기존 버전에서 두 잠금 환경 변수가 없으면 꺼진 상태로 봐요. DB나 잠금 방식을 바꿀 때는 쓰기와 작업자를 멈추고, 호환되는 두 색상과 복구 경로를 별도로 확인해요.

RDS 전환을 마친 뒤 운영 환경 변수 `RESERVE_RDS_HOST`와 비밀값 `RESERVE_RDS_TRUST_PASSWORD`, 제한 계정의 `DB_APP_PASSWORD`를 사용해요. 서버의 `/home/ubuntu/reserve-db/reserve-rds-ca.p12`와 배포할 색상별 연결 설정 파일은 읽기 전용으로 연결해요. 호스트가 비어 있으면 기존 컨테이너 DB 구성만 허용해요. 호스트나 인증서 설정을 지워도 RDS에서 기존 DB로 자동 전환되지 않아요.

릴리스용 [압축 백업](backup.md)은 `vX.Y.0` 전환 전에만 받아요. 모든 배포에서 기존 복구 수단과 호환성 검사는 유지해요.

1. 백엔드·프론트엔드 검사와 필수 보안 검사를 실행해요.
2. 같은 커밋으로 API 이미지와 앱·소개·이전 주소 호환 화면을 만들어요.
3. 새 서버와 화면을 준비하고 정상 응답을 확인해요.
4. Nginx가 API와 화면을 함께 전환해요.
5. 전환 뒤 상태를 확인하고, 실패하면 이전 API와 화면으로 함께 돌아가요.

동일 입력의 유효한 성공 증거를 먼저 확인해요. 새 검사가 필요하면 프론트 기본·단위 검사와 PC·모바일 브라우저 검사를 별도 러너에서 동시에 시작해요. `test-frontend`에서 필요한 결과를 모두 확인한 뒤 빌드를 열어요. 서로 다른 실행기 이미지의 결과는 재사용 증거로 발행하지 않아요.

`build-frontend`는 커밋 SHA를 표시한 운영용 `dist`를 로컬 프리뷰 서버에 올려 데스크톱 Chromium으로 AI 버튼과 대화 배경의 표시 범위·움직임, 작성창·말풍선, 임시보관함 보기 전환과 새로고침을 검사해요. 테스트는 가상 계정과 응답을 사용해요. 개발 서버 검사 결과를 재사용해도 이 검사는 매번 실제 빌드에 실행하며, 성공한 `dist`만 같은 CI 실행의 배포 산출물로 게시해요.

백엔드 테스트 잡은 프론트 작업과 병렬로 Java를 컴파일해요. 테스트 성공 증거를 재사용하면 현재 커밋의 Java만 컴파일해요. `bootJar`는 같은 실행의 프론트 HTML과 같은 실행·시도의 Java 컴파일 캐시를 사용해요. 캐시를 받을 수 없거나 Gradle 입력이 달라지면 소스에서 다시 컴파일하고, 완성된 JAR로 이미지를 만들고 검사해요.

CI.yml은 검사·필수 빌드·보안 검사와 같은 이미지의 게시를 맡아요. `main` 대상 PR 제목과 `main`에 기록된 최종 커밋 제목은 앱 버전과 일치하는 `release: vX.Y.Z` 형식이어야 해요. PR 제목만 고친 경우 기존 CI를 다시 실행하면 현재 제목을 읽어요. 문서 전용 변경은 PR에서 검사해요. 배포 대상 경로가 바뀐 원본 저장소의 `main` push CI가 취소 없이 테스트·빌드 네 잡을 통과하면 `workflow_dispatch`로 독립 CD.yml을 호출해요. 브라우저 검사 증거를 재사용한 실행에도 같은 조건을 적용해요. CD 정의는 기본 브랜치 dev에도 있어야 하고, 실행 브랜치는 `production`이 허용하는 main이에요.

CD는 실행 SHA가 요청의 원본 SHA와 일치하고 여전히 최신 main인지 확인해요. 같은 저장소의 main push CI 실행 ID·시도 번호·전체 성공·필수 검사 및 빌드 4개와 호출 잡의 성공, 같은 SHA의 최신 CodeQL 성공을 확인해요. 검증한 원본 CI 값으로 체크아웃과 프론트·소개 산출물 다운로드를 고정하고, 백엔드는 해당 CI 시도 번호까지 담긴 이미지 명세의 digest로 고정해요. CodeQL 대기 뒤와 서버 접근 전에도 원본 CI의 재실행·최신 main·CodeQL 상태를 확인해요. SSH 준비와 전환은 CD에만 두고 production 환경·건강 확인·스키마·RAM·복구 관문을 유지해요. 원본 CI 시도가 그대로면 실패한 CD 실행을 다시 실행해요. 원본 CI를 다시 실행했다면 새 시도에서 이미지 명세를 만들고 그 시도가 호출한 CD를 사용해요.

CD는 프론트·소개 산출물과 Nginx 설정·스테이징 스크립트를 한 묶음으로 전송해요. EC2에서 SHA-256을 검증하고 실행별 임시 디렉터리에 푼 뒤 같은 커밋의 화면을 준비해요.

전환 뒤 앱·소개 사이트의 `release-id.txt`와 운영 커밋 SHA를 대조해요. 화면 변경은 서비스의 정상 진입 경로에서 확인해요. 검증한 SHA에 태그와 GitHub Release를 기록하고 [Git 워크플로](../rules/git-workflow.md)에 따라 `dev` 계보를 연결해요. 이미 게시한 릴리스 본문을 동기화하기 전에 해당 태그의 CHANGELOG와 현재 본문을 대조해 통합 배포의 변경 범위를 보존해요.

`dev`에서 백엔드 Gradle 빌드 정의나 잠금 파일이 바뀌면 별도 워크플로가 의존성 스냅샷을 GitHub Dependency Graph에 제출해요.

## GitHub Actions 설정

운영 잡은 `production` 환경을 사용하며 배포 브랜치는 `main`이에요.

| 구분 | 저장소 범위 | 운영 환경 범위 |
|---|---|---|
| Secrets | 여러 워크플로에서 쓰는 비밀값 | 운영 잡만 쓰는 비밀값 |
| Variables | 여러 워크플로에서 쓰는 공개 가능한 설정 | 운영에서만 쓰는 기능 설정·기한·한도 |

같은 이름의 Secret을 두 범위에 두면 운영 잡에서는 환경 값이 우선해요. 코드에서는 비밀값을 `secrets`, 공개 가능한 값을 `vars`로 읽어요. 새 이름은 [코드 규칙](../rules/code-conventions.md)을 따라요.

## 구성 파일 위치

Compose 파일은 infra/compose, Alloy·Promtail 설정은 infra/logging에 있어요. 저장소에서는 프로젝트 루트·환경 파일·상대 mount 기준을 유지하는 다음 도구를 사용해요.

```sh
bash scripts/compose.sh mysql config
bash scripts/compose.sh monitoring -f infra/compose/docker-compose-observability.yml config
```

monitoring-email·observability·alloy는 독립 프로젝트가 아닌 monitoring의 overlay예요. monitoring과 -f로 함께 지정하고 실제 기동할 서비스도 명시해요. Alloy와 Promtail을 동시에 기동하지 않아요.

기존 COMPOSE_PROJECT_NAME과 -p 선택은 유지하며 이름을 바꿔 새 데이터 볼륨을 만들지 않아요. 운영 앱 배포는 Compose 파일만 /home/ubuntu에 펼쳐 기존 경로를 사용하고 보조 스크립트는 /home/ubuntu/scripts에 유지해요. 운영 모니터링·DB·Redis를 이 도구로 재생성하는 승인은 포함하지 않아요. 기존 Alloy 설정 경로는 RESERVE_ALLOY_CONFIG_PATH로 지정할 수 있어요.

## 배포 조건

- 새 서버가 실제 데이터 구조와 호환되어야 해요.
- 기존·후보 앱은 호스트의 `/var/log/reserve/app.log`에 같은 비특권 UID 100·GID 101로 기록해요. 이미지 빌드에서 패키지를 갱신하기 전에 이 번호를 예약해요. CD는 기동 전 두 이미지의 기본 사용자로 기존 파일의 쓰기 권한과 디렉터리의 회전 권한을 확인해요.
- 새 앱을 시작하기 직전에 가용 물리 메모리를 확인해요. 초기 기준은 기존 앱 사용량과 768MiB 중 큰 값에 256MiB 여유를 더하며, 이미 실행 중인 대상 앱은 추가 성장분만 계산해요. swap을 가용 RAM으로 더하지 않고, 읽기 실패나 부족 시 기존 서비스를 유지한 채 배포를 중단해요. 이 기준은 부하 수용량을 보장하지 않아요.
- 운영 앱 계정은 제한된 권한과 스키마 검사 설정(validate)을 사용해요.
- 회원·비회원 첨부의 공유 한도는 `RESERVE_RESOURCE_LIMITS_ENABLED`로 켜요. 운영 기본값은 `false`예요. 운영에서는 기존 `reserve_app` Redis 계정과 공유 네임스페이스를 사용해요. 공유 상태를 확인할 수 없으면 파일 저장 전에 503과 5초의 재시도 시간을 반환해요. 사용자 한도를 넘으면 429와 실제 대기 시간을 반환해요.
- 운영 결제 자동 확인은 Blue·Green이 같은 Redis를 사용해요. CD는 대상 앱 기동 전에 Redis 활성 설정과 `reserve_app` 계정, 기존 ACL·메모리·영속성 검사를 확인해요.
- 데이터 구조가 바뀌면 기존 데이터와 복구 버전의 호환성을 확인해요.
- 운영 전환과 데이터·결제·권한 변경은 승인된 범위에서 진행해요.
- 기기 세션과 입장 대기를 포함하는 이미지는 같은 계약의 복구 이미지를 요구해요. 이전 이미지를 호환 버전으로 다시 표시해서 통과시키지 않아요.
- 자동 비상 입장 정책을 포함하는 후보와 복구 이미지는 모두 `waiting-signup-hidden-feed-oauth-login-session-admission-mfa-completion-test-settlement-v11` 계약과 실제 구현을 갖춰야 해요.
- v11에 더해 활성·후보·복구 이미지는 필수 `review-profile-once-v1` 실제 JAR 검사를 통과해야 해요. 이미지 빌드와 CI, 활성 앱 감지, 새 앱 시작 전, 화면 전환 직전에 같은 검사를 실행해요. 라벨을 다시 붙여 구버전을 허용하지 않아요.
- Pro, 프로필 활동·개인 대화 설정, 관리자 메일 발송 원장, 광고 구매약관 기록은 각각 기본 비활성이에요. 해당 운영 스키마와 기능별 준비를 마친 뒤 독립적으로 켜요. Pro 또는 프로필 쓰기를 켜는 배포는 시작 전과 전환 직전에 후보·복구 이미지의 `/app.jar`에서 해당 동작을 실행해요.
- 활동 공개 범위와 개인 채팅 설정은 `RESERVE_PROFILE_ACTIVITY_CONTROLS_ENABLED`로 열어요. 새 배지 선택을 저장하기 전 후보와 복구 이미지가 모두 `--plan-badges-v2` 검사를 통과해야 해요. 복구 시에도 새 배지 값을 읽을 수 있는 이미지로 돌아가고 기존 공개 범위와 TEST 주문 내역을 보존해요. [프로 TEST 설정](payments.md#프로-test-결제와-내역)을 확인해요.
- 프로필 쓰기를 꺼도 저장된 활동 공개 범위와 기존 개인 대화의 참가자 제한을 적용해요. Pro를 끄면 가게 등록 한도가 해제돼요. 처음 켤 때는 호환 이미지를 먼저 비활성 상태로 배포하고, 같은 `RESERVE_BUSINESS_PLAN_ENABLED=true`로 두 슬롯을 차례로 배포해요. 첫 전환 실패 시 자동 원복은 직전 비활성 컨테이너로 연결해요. 양쪽이 활성 설정으로 기동한 것을 확인한 뒤 한도 정책을 시행하고 유료 자격을 반영해요. 정리된 복구 슬롯은 해당 digest와 같은 설정으로 다시 기동하고 상태를 확인한 뒤 연결해요.
- [JAR 검사 도구](../../backend/tools/VerifyReleaseCompatibility.java)는 실제 `app.jar`의 별칭·공개 범위·작성 이력 매핑과 조건부 소비 쿼리를 확인하고, 합성 의존성으로 익명 응답·프로필 접근·리뷰 삭제 후 재작성 거절을 실행해요. 앱이나 Spring·DB는 시작하지 않아요. [이미지 검사](../../scripts/check-release-compatibility-image.sh)는 불변 digest만 받고 네트워크 없이 읽기 전용 컨테이너에서 실행해요. `reserve.compat-loader=nested-jar-v1` 이미지는 JAR에 포함된 Spring Boot 로더로 라이브러리를 직접 읽으며 메모리 256MiB·임시 공간 32MiB를 상한으로 둬요. 기존 이미지는 라이브러리를 임시 공간에 풀기 때문에 메모리 384MiB·임시 공간 256MiB를 유지해요. 라벨은 한도만 결정해요. 각 이미지에서 같은 필수 계약을 순차 검사하고, 조회나 검사가 실패하면 중단해요. 이 검사는 운영 DB 스키마·실제 SQL 동시성·부하 시험을 대신하지 않아요.
- 새 세션·예약 요청·MFA·가상 정산 테이블과 예약 종료 컬럼을 준비한 뒤 실제 후보와 복구 JAR의 제한 계정 validate를 확인해요.
- MFA 등록 전에는 후보·복구 이미지 모두 v11 계약과 같은 MFA 암호화 키를 갖춰야 해요. v10 이미지에 새 라벨만 붙여 복구에 사용하지 않아요.
- MFA 필수 정책·자동 완료 작업·TEST 정산은 각 설정으로 활성화해요. DDL 준비와 운영 활성화는 별도예요.
- 인기 예약 입장 대기는 기본으로 꺼져 있어요. 운영 Redis·행사 설정·상태 marker를 별도로 준비해야 켤 수 있어요.

현재 실행 버전이 새 데이터 계약을 읽지 못하면 일반 자동 배포는 시작 단계에서 거부돼요. 첫 계약 전환은 검증된 새 계약의 복구 묶음과 직전 백업을 준비하고, 승인된 쓰기 중지·DDL·실제 JAR 검사·수동 전환을 거쳐요. 새 세션이 발급된 뒤에는 이전 계약 이미지나 테이블 삭제로 단순 복귀하지 않아요.

리뷰 별칭·프로필 공개 범위·예약별 작성 이력을 도입할 때도 같은 첫 전환 절차를 적용해요. 기존 v11 이미지가 실제 JAR 검사를 통과하지 못하면 자동 배포를 허용하지 않아요. 후보와 복구의 정확한 JAR·이미지 digest를 검증하고, 승인된 세 SQL과 작성 이력 backfill을 준비한 뒤 전환해요. 새 별칭이나 작성 이력이 저장된 뒤에는 이를 무시하는 구버전으로 복구하지 않아요.

## 이미지와 Ubuntu 보안

PR과 main 빌드 모두 최신 기반 이미지를 가져와 캐시 없이 앱 이미지를 만들고, 고정 버전·SHA-256을 확인한 Trivy로 OS 패키지와 JAR 의존성을 검사해요. HIGH·CRITICAL 취약점, 지원 종료 OS 또는 검사 실패는 이미지 게시와 배포를 중단해요. 수정 버전이 없는 취약점도 자동으로 제외하지 않아요. 검사가 끝난 동일 이미지에만 커밋 태그를 붙여요. 앱 컨테이너는 기존 일반 사용자 실행에 더해 Linux capability를 모두 제거하고 추가 권한 획득을 차단해요.

앱의 Alpine 기반 이미지 검사와 Ubuntu 호스트 검사는 별개예요. 호스트에서는 `python3 scripts/inspect-ubuntu-security.py`로 Ubuntu 버전·실행 커널·주요 설치 패키지·재부팅 필요 표식·APT 캐시 시각만 읽을 수 있어요. 이 도구는 네트워크 연결, 패키지 갱신, 재시작을 하지 않으며 결과만으로 취약점이 없다고 판정하지 않아요. 실제 설치 버전을 [Ubuntu 보안 공지](https://ubuntu.com/security/notices) 및 해당 Ubuntu 릴리스의 수정 패키지 버전과 대조해야 해요.

필수 항목을 읽지 못하면 `PARTIAL` 또는 `UNKNOWN`과 종료 코드 2를 반환해요. APT 성공 stamp가 원래 없는 구성은 그 부재만으로 실패하지 않지만 Release 메타데이터도 없거나 읽지 못하면 `PARTIAL`이에요. `OBSERVED`와 종료 코드 0은 수집 완료만 뜻하며 패치 완료나 CVE 미영향을 뜻하지 않아요.

운영 패치에는 해당 CVE·패키지·서비스 영향·백업과 복구 경로·재시작 시간을 먼저 확정해요. 배포 중에는 `apt upgrade`, Docker·SSH 재시작, 커널 재부팅을 함께 실행하지 않아요. 패치 뒤 설치 버전뿐 아니라 실제 실행 커널과 서비스도 확인해요. nginx·MySQL·Redis·관측 컨테이너는 앱 이미지 검사 범위에 포함되지 않으므로 각 실행 이미지와 보존 볼륨을 별도로 검증해요.

앱 포트 8080·8081은 호스트 루프백에만 연결하고 nginx는 `reserve-ingress` 내부망의 전용 별칭으로 앱에 연결해요. nginx `172.30.30.2`, blue `.3`, green `.4`를 `172.30.30.0/29`에서 고정하고 nginx 주소 하나만 신뢰해요. 이 전환에는 Docker Engine 28 이상과 nginx 1.27.3 이상이 필요해요. nginx는 Docker DNS와 공유 upstream zone을 사용해 비활성 앱의 부재·교체를 처리해요. [Docker 포트 공개](https://docs.docker.com/engine/network/port-publishing/)와 [nginx 동적 주소 확인](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#resolve)을 참고해요.

최초 전환은 별도 승인 후 `python3 scripts/prepare-ip-protection.py prepare-network --apply`로 내부망을 만들고 nginx와 현재 활성 앱에 추가 연결해요. 기존 망·라우팅을 먼저 끊지 않아요. 도구는 대역 충돌·소유·고정 주소·실제 활성 upstream을 검사해요. 배포는 `check-network`를 통과한 뒤 새 앱을 만들며 기존 메모리·호환성·원자적 전환·복구 관문을 유지해요. 이전 호스트 사설 주소를 쓰는 nginx에 포트 제한만 먼저 적용하지 않아요.

Redis 계정 전환도 별도 승인해요. 기존 관리자 설정과 독립된 앱 키를 보호 파일로 준비하고 `prepare-ip-protection.py prepare-acl --apply --admin-config <보호된 redis.conf> --app-key <보호된 앱 키> --output <새 보호된 users.acl>`을 사용해요. 도구는 기존 관리자 권한·인증을 대조하고 앱 권한만 제한하며 ACL을 Redis UID 999가 읽도록 저장해요. `RESERVE_REDIS_ACL_PATH`와 읽기 전용 ACL을 적용하는 Redis 재시작은 진행 중 입장 관문·쓰기를 확인한 승인된 중지 시간에 수행해요. 앱은 새 `RESERVE_REDIS_USERNAME=reserve_app`·전용 암호를 사용해요. 기존 관리자 암호·설정과 직전 compose는 복구에 보존해요.

첫 배포는 IP 보호를 끈 상태로 프록시·제한 Redis 계정·새 앱을 전환하고 같은 SHA의 호환 복구를 확인해요. `check-redis`·필수 CI·외부 앱 포트의 직접 연결 차단·실제 프록시 경유 로그인 확인 뒤 같은 검증 이미지로 IP 보호만 활성화해요. 인증 상태가 새로 생긴 뒤에는 IP 변수를 끈 같은 SHA를 우선 복구 대상으로 사용해요. 최초 인프라 전환이 실패하면 직전 앱·nginx·프론트와 Redis 설정·인증으로 복귀하며 새 내부망은 롤백 확인 전에 제거하지 않아요. 격리 프록시 검사는 `RESERVE_PROXY_INTEGRATION=true python3 scripts/tests/ip_protection_test.py ProxyIntegrationTest`예요.

공유 인증 제한은 기본 비활성이에요. 활성화 전에 제한을 끈 새 이미지를 먼저 배포하고, 실제 새 JAR을 포함하는 `reserve.auth-compat=browser-sensitive-shared-limits-v1` 후보·복구 이미지와 대응 설정을 준비해요. 구형 v11 이미지에 라벨만 붙여 복구 대상으로 사용하지 않아요. 활성 상태의 자동 배포는 대상 시작 전과 경로 전환 직전에 후보·복구 이미지의 인증 호환 표시를 모두 확인해요.

활성화는 전용 HMAC 키·epoch·제한 ACL과 기존 로컬 제한의 접수 중지부터 10분을 확보하는 전환 절차를 준비한 뒤 별도로 승인해요. `prepare-auth-limits --apply`의 사전 대기만으로 기존 앱의 마지막 로컬 인증 시도까지 만료됐다고 판단하지 않아요. 승인된 전환과 읽기 전용 `check-auth-limits`를 마친 같은 이미지로 진행해요. 장애 중에는 공유 제한을 로컬 제한으로 자동 전환하지 않아요. 복구도 같은 인증 계약·키·epoch를 우선 유지하며 Redis 재시작·복원·marker 소실 후에는 다시 10분 대기해요. 비활성화나 이전 이미지로의 복귀는 공유 제한이 사라지는 별도 설정 변경으로 승인받아요.

## 소개 사이트의 서비스 미리보기

로컬 소개 서버는 `node marketing/preview.mjs`로 시작해요. 루프백4174에서 정적 산출물과 동영상의 범위 응답을 제공하며 운영 설정이나 API 프록시를 불러오지 않아요. 미완성 인물 영상은 로컬 빌드의 `--local-hero-preview=MP4의 절대 경로` 인수로만 포함할 수 있어요. `--local-hero-end=초`를 함께 지정하면 원본을 편집하지 않고 그 시점까지 재생해요. `--local-hero-bridge`는 검토한 연결 영상과 SHA256이 일치할 때만 추적 합성을 적용해요. 다른 영상의 좌표로 재사용하지 않아요. CI에서 로컬 영상 인수는 거부하고 원본 파일은 수정하지 않아요. 정식 영상 자산의 공개 포함과 운영 적용은 별도로 검토해요.

소개 빌드는 실제 앱 컴포넌트·공통 테마를 별도 `/service-preview/` 산출물로 만들어요. 런타임 환경 파일이나 실제 인증·결제 API는 연결하지 않고 예시 데이터 어댑터만 사용해요. iframe에는 `allow-scripts allow-forms`만 주며 저장소 격리 스크립트를 화면 코드보다 먼저 불러와요. 글꼴은 격리된 문서에서 교차 출처 요청이 생기지 않도록 포함해요. 이 지연 로드 산출물의 용량도 릴리스 검토 대상으로 다루며 기존 앱의 빌드·보안·예산 관문을 대체하지 않아요.

운영 반영 전에는 소개 도메인의 `/service-preview/` 응답에만 별도 헤더가 필요해요. `X-Frame-Options: SAMEORIGIN`과 `frame-ancestors 'self'`로 같은 소개 사이트의 포함을 허용해요. 해당 문서의 CSP는 `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`로 제한해요. `unsafe-inline`은 이 문서의 AntD 스타일에만 필요해요. 상위 경로의 `DENY`·`frame-ancestors 'none'`·더 엄격한 CSP를 이 응답에 중복 적용하면 표시가 차단되므로 실제 응답을 확인해요. 소개 루트와 실제 앱의 보호 헤더는 유지하며 이 경로의 운영 설정 변경은 별도로 승인해요.

## 관련 코드

- [CI](../../.github/workflows/CI.yml) · [CD](../../.github/workflows/CD.yml)
- [Nginx 설정](../../nginx)
- [화면 전환 도구](../../scripts/domain-release.sh)

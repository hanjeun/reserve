#!/usr/bin/env bash
# 앱의 DB·Redis에 연결하지 않고 폐기 가능한 합성 환경에서 검사한다.
set +x
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
gradle_filters=()
measure_search=false
mysql84=0
streams=0
while (($#)); do
    if [[ "$1" == --mysql84 ]]; then mysql84=1; shift; continue; fi
    if [[ "$1" == --streams ]]; then streams=1; shift; continue; fi
    if [[ "$1" == --search-cost ]]; then measure_search=true; shift; continue; fi
    if [[ "$1" != --tests || $# -lt 2 || ! "$2" =~ ^[A-Za-z0-9_.*?$]+$ ]]; then
        printf 'Only --mysql84, --streams, --search-cost and pairs of --tests and Java test patterns are accepted\n' >&2
        exit 2
    fi
    gradle_filters+=(--tests "$2")
    shift 2
done

command -v docker >/dev/null || { printf 'Docker is required for isolated backend checks\n' >&2; exit 1; }
export DOCKER_CONTEXT=default
export DOCKER_CONFIG="${HOME:?HOME is required}/.docker"
export MSYS_NO_PATHCONV=1
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
fixture_endpoint=$(docker --context default context inspect default --format '{{.Endpoints.docker.Host}}')
case "$fixture_endpoint" in
    unix:///*|npipe:////./pipe/*) ;;
    *) printf 'Isolated backend checks require the default local Docker engine\n' >&2; exit 1 ;;
esac

mysql_image='mysql@sha256:4af1f8815716546f5b12410f7621f37f93db8dd11a184706ef59111930b8c2ff'
if [[ "$mysql84" == 1 ]]; then
    mysql_image='mysql@sha256:2eefa37102820b382a2655dd5f0d3c237dc9e7101881cf8606f0552b134676ac'
fi
redis_image='redis@sha256:5f2e6a105b2a8cc721911d5d29aadb032c25fe55b43e829e3d03413753ff47c2'
for fixture_image in "$mysql_image" "$redis_image"; do
    if ! docker --context default image inspect "$fixture_image" >/dev/null 2>&1; then
        docker --context default pull --quiet "$fixture_image" >/dev/null
    fi
done

random_hex() { od -An -N "$1" -tx1 /dev/urandom | tr -d ' \n'; }
fixture_suffix=$(random_hex 4)
stream_password=$(random_hex 32)
fixture_owner=$(random_hex 16)
fixture_root_password=$(random_hex 32)
fixture_login_password=$(random_hex 32)
fixture_admission_password=$(random_hex 32)
fixture_capacity_password=$(random_hex 32)
fixture_oauth_password=$(random_hex 32)
fixture_mfa_password=$(random_hex 32)
fixture_signup_password=$(random_hex 32)
fixture_review_password=$(random_hex 32)
fixture_financial_password=$(random_hex 32)
fixture_auth_state_password=$(random_hex 32)
fixture_feed_state_password=$(random_hex 32)
fixture_name="reserve-backend-isolated-$fixture_suffix"
fixture_id=''
cleanup() {
    local result=$?
    trap - EXIT
    local target owner owned_ids
    local targets=("${fixture_id:-$fixture_name}")
    if owned_ids=$(docker --context default ps --all --quiet --filter "label=kr.it.reserve.isolated-test-owner=$fixture_owner"); then
        while IFS= read -r target; do
            [[ -z "$target" ]] || targets+=("$target")
        done <<< "$owned_ids"
    else
        printf 'Could not enumerate this run owned containers for cleanup\n' >&2
        [[ $result != 0 ]] || result=1
    fi
    for target in "${targets[@]}"; do
        if docker --context default container inspect "$target" >/dev/null 2>&1; then
            owner=$(docker --context default inspect --format '{{ index .Config.Labels "kr.it.reserve.isolated-test-owner" }}' "$target")
            if [[ "$owner" == "$fixture_owner" ]]; then
                if ! docker --context default rm --force --volumes "$target" >/dev/null 2>&1; then
                    printf 'Owned fixture container cleanup failed\n' >&2
                    [[ $result != 0 ]] || result=1
                fi
            else
                printf 'Refusing cleanup of a container without this run owner label\n' >&2
                [[ $result != 0 ]] || result=1
            fi
        fi
    done
    exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fixture_performance_schema=OFF
[[ "$measure_search" == false ]] || fixture_performance_schema=ON
fixture_id=$(MYSQL_ROOT_PASSWORD="$fixture_root_password" docker --context default run --detach --rm \
    --name "$fixture_name" --label "kr.it.reserve.isolated-test-owner=$fixture_owner" \
    --memory=768m --memory-swap=768m --pids-limit=256 \
    --tmpfs /var/lib/mysql:rw,nosuid,nodev,size=768m --tmpfs /var/run/mysqld:rw,nosuid,nodev,size=16m \
    --publish 127.0.0.1::3306 --env MYSQL_ROOT_PASSWORD "$mysql_image" \
    --default-time-zone=+00:00 --innodb-buffer-pool-size=64M --innodb-redo-log-capacity=32M \
    --max-connections=100 --performance-schema="$fixture_performance_schema" --skip-log-bin)
[[ "$fixture_id" =~ ^[0-9a-f]{64}$ ]] || { printf 'Invalid owned MySQL fixture identity\n' >&2; exit 1; }
mysql_ready=false
for ((attempt=0; attempt<60; attempt++)); do
    if docker --context default exec "$fixture_id" sh -c \
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=TCP --host=127.0.0.1 --connect-timeout=2 --user=root --batch --silent --execute="SELECT 1"' \
        >/dev/null 2>&1; then
        mysql_ready=true
        break
    fi
    sleep 1
done
[[ "$mysql_ready" == true ]] || { printf 'Synthetic MySQL startup failed\n' >&2; exit 1; }
fixture_address=$(docker --context default port "$fixture_id" 3306/tcp)
[[ "$fixture_address" =~ ^127[.]0[.]0[.]1:([0-9]+)$ ]] || { printf 'MySQL fixture is not loopback only\n' >&2; exit 1; }
fixture_port=${BASH_REMATCH[1]}
fixture_login_db="reserve_release_login_$fixture_suffix"
fixture_admission_db="reserve_release_admission_$fixture_suffix"
fixture_capacity_db="reserve_release_capacity_$fixture_suffix"
fixture_upload_db="reserve_release_upload_$fixture_suffix"
fixture_oauth_db="reserve_release_oauth_$fixture_suffix"
fixture_mfa_db="reserve_release_mfa_$fixture_suffix"
fixture_signup_db="reserve_release_signup_$fixture_suffix"
fixture_review_db="reserve_release_review_$fixture_suffix"
fixture_financial_db="reserve_release_financial_$fixture_suffix"
fixture_auth_state_db="reserve_release_auth_state_$fixture_suffix"
fixture_recovery_db="reserve_release_recovery_$fixture_suffix"
fixture_feed_state_db="reserve_release_feed_state_$fixture_suffix"
fixture_login_user="reserve_login_test$fixture_suffix"
fixture_admission_user="reserve_admission_test$fixture_suffix"
fixture_capacity_user="reserve_capacity_test$fixture_suffix"
fixture_oauth_user="reserve_oauth_test$fixture_suffix"
fixture_mfa_user="reserve_mfa_test$fixture_suffix"
fixture_signup_user="reserve_signup_test$fixture_suffix"
fixture_review_user="reserve_review_test$fixture_suffix"
fixture_financial_user="reserve_financial_test$fixture_suffix"
fixture_auth_state_user="reserve_auth_state_test$fixture_suffix"
fixture_feed_state_user="reserve_feed_state_test$fixture_suffix"
# 생성 값의 문자 범위를 제한하고 원문 SQL·자격증명은 출력하지 않는다.
if ! docker --context default exec -i "$fixture_id" sh -c \
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=socket --user=root --batch --silent' \
    >/dev/null 2>&1 <<SQL
CREATE DATABASE $fixture_login_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_admission_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_capacity_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_upload_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_oauth_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_mfa_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_signup_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_review_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_financial_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_auth_state_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_recovery_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE $fixture_feed_state_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER '$fixture_login_user'@'%' IDENTIFIED BY '$fixture_login_password';
CREATE USER '$fixture_admission_user'@'%' IDENTIFIED BY '$fixture_admission_password';
CREATE USER '$fixture_capacity_user'@'%' IDENTIFIED BY '$fixture_capacity_password';
CREATE USER '$fixture_oauth_user'@'%' IDENTIFIED BY '$fixture_oauth_password';
CREATE USER '$fixture_mfa_user'@'%' IDENTIFIED BY '$fixture_mfa_password';
CREATE USER '$fixture_signup_user'@'%' IDENTIFIED BY '$fixture_signup_password';
CREATE USER '$fixture_review_user'@'%' IDENTIFIED BY '$fixture_review_password';
CREATE USER '$fixture_financial_user'@'%' IDENTIFIED BY '$fixture_financial_password';
CREATE USER '$fixture_auth_state_user'@'%' IDENTIFIED BY '$fixture_auth_state_password';
CREATE USER '$fixture_feed_state_user'@'%' IDENTIFIED BY '$fixture_feed_state_password';
CREATE USER 'reserve_app'@'%' IDENTIFIED BY '$fixture_mfa_password';
GRANT ALL PRIVILEGES ON $fixture_login_db.* TO '$fixture_login_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_admission_db.* TO '$fixture_admission_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_capacity_db.* TO '$fixture_capacity_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_upload_db.* TO '$fixture_capacity_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_oauth_db.* TO '$fixture_oauth_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_mfa_db.* TO '$fixture_mfa_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_signup_db.* TO '$fixture_signup_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_review_db.* TO '$fixture_review_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_financial_db.* TO '$fixture_financial_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_auth_state_db.* TO '$fixture_auth_state_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_recovery_db.* TO '$fixture_auth_state_user'@'%';
GRANT ALL PRIVILEGES ON $fixture_feed_state_db.* TO '$fixture_feed_state_user'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON $fixture_mfa_db.* TO 'reserve_app'@'%';
SQL
then
    printf 'Synthetic MySQL account/schema preparation failed\n' >&2
    exit 1
fi
if [[ "$measure_search" == true ]]; then
    docker --context default exec -i "$fixture_id" sh -c \
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --protocol=socket --user=root --batch --silent' \
        >/dev/null 2>&1 <<SQL
GRANT SELECT ON performance_schema.events_statements_summary_by_digest TO '$fixture_login_user'@'%';
SQL
fi
printf 'Owned MySQL fixture ready; backend checks use dedicated synthetic databases\n'
# Bash의 변수 목록에 드러나지 않는 외부 환경변수도 env -i로 제거한다.
runtime_environment=()
for variable in PATH HOME USERPROFILE USERNAME APPDATA LOCALAPPDATA SYSTEMROOT SystemRoot WINDIR windir COMSPEC ComSpec PATHEXT TEMP TMP TMPDIR JAVA_HOME GRADLE_USER_HOME LANG LC_ALL LC_CTYPE MSYSTEM; do
    if [[ -v "$variable" ]]; then runtime_environment+=("$variable=${!variable}"); fi
done
gradle_cache_options=()
if [[ -n "${RESERVE_CI_JAVA_CACHE_DIR:-}" ]]; then
    runtime_environment+=("RESERVE_CI_JAVA_CACHE_DIR=$RESERVE_CI_JAVA_CACHE_DIR")
    gradle_cache_options+=(--build-cache)
fi
fixture_environment=(
    "RESERVE_TEST_MYSQL84=$mysql84"
    "RESERVE_SEARCH_COST_TEST=$measure_search"
    "DOCKER_CONTEXT=default" "DOCKER_CONFIG=$HOME/.docker" "MSYS_NO_PATHCONV=1" "AWS_EC2_METADATA_DISABLED=true"
    "RESERVE_MYSQL_LOGIN_TEST_ISOLATED=1" "RESERVE_ADMISSION_MYSQL_TEST=1" "RESERVE_CAPACITY_MYSQL_TEST=1" "RESERVE_MYSQL_OAUTH_TEST_ISOLATED=1"
    "RESERVE_MYSQL_MFA_TEST_ISOLATED=1" "RESERVE_MYSQL_SIGNUP_TEST_ISOLATED=1" "RESERVE_REDIS_INTEGRATION=true"
    "RESERVE_MYSQL_REVIEW_TEST_ISOLATED=1" "RESERVE_MYSQL_FINANCIAL_TEST_ISOLATED=1"
    "RESERVE_MYSQL_AUTH_STATE_TEST_ISOLATED=1" "RESERVE_MYSQL_FEED_STATE_TEST_ISOLATED=1"
    "RESERVE_AI_REDIS_TEST=1" "RESERVE_ADMISSION_REDIS_TEST=1" "RESERVE_SERVICE_ADMISSION_HELPER_REDIS_TEST=1" "RESERVE_ISOLATED_TEST_OWNER=$fixture_owner"
    "RESERVE_MYSQL_LOGIN_TEST_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_login_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_MYSQL_LOGIN_TEST_USER=$fixture_login_user" "RESERVE_MYSQL_LOGIN_TEST_PASSWORD=$fixture_login_password"
    "RESERVE_ADMISSION_MYSQL_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_admission_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_ADMISSION_MYSQL_USER=$fixture_admission_user" "RESERVE_ADMISSION_MYSQL_PASSWORD=$fixture_admission_password"
    "RESERVE_CAPACITY_MYSQL_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_capacity_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_CAPACITY_MYSQL_USER=$fixture_capacity_user" "RESERVE_CAPACITY_MYSQL_PASSWORD=$fixture_capacity_password"
    "RESERVE_MYSQL_OAUTH_TEST_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_oauth_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_MYSQL_OAUTH_TEST_USER=$fixture_oauth_user" "RESERVE_MYSQL_OAUTH_TEST_PASSWORD=$fixture_oauth_password"
    "RESERVE_MYSQL_MFA_TEST_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_mfa_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_MYSQL_MFA_TEST_USER=$fixture_mfa_user" "RESERVE_MYSQL_MFA_TEST_PASSWORD=$fixture_mfa_password"
    "RESERVE_MYSQL_SIGNUP_TEST_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_signup_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_MYSQL_SIGNUP_TEST_USER=$fixture_signup_user" "RESERVE_MYSQL_SIGNUP_TEST_PASSWORD=$fixture_signup_password"
    "RESERVE_MYSQL_REVIEW_TEST_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_review_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_MYSQL_REVIEW_TEST_USER=$fixture_review_user" "RESERVE_MYSQL_REVIEW_TEST_PASSWORD=$fixture_review_password"
    "RESERVE_MYSQL_FINANCIAL_TEST_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_financial_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_MYSQL_FINANCIAL_TEST_USER=$fixture_financial_user" "RESERVE_MYSQL_FINANCIAL_TEST_PASSWORD=$fixture_financial_password"
    "RESERVE_MYSQL_AUTH_STATE_TEST_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_auth_state_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_MYSQL_AUTH_STATE_TEST_USER=$fixture_auth_state_user" "RESERVE_MYSQL_AUTH_STATE_TEST_PASSWORD=$fixture_auth_state_password"
    "RESERVE_MYSQL_RECOVERY_TEST_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_recovery_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_MYSQL_FEED_STATE_TEST_URL=jdbc:mysql://127.0.0.1:$fixture_port/$fixture_feed_state_db?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC"
    "RESERVE_MYSQL_FEED_STATE_TEST_USER=$fixture_feed_state_user" "RESERVE_MYSQL_FEED_STATE_TEST_PASSWORD=$fixture_feed_state_password"
)
if [[ "$streams" == 1 ]]; then
    # 앱의 6379 포트와 분리하고 이 실행에서 생성한 테스트 키만 사용해요.
    stream_id=$(docker --context default run --detach --rm --pull=never --read-only \
        --label "kr.it.reserve.isolated-test-owner=$fixture_owner" --user 999:999 \
        --cap-drop=ALL --security-opt=no-new-privileges --memory=128m --pids-limit=64 \
        --tmpfs /tmp:rw,noexec,nosuid,size=8m,uid=999,gid=999 --tmpfs /data:rw,noexec,nosuid,size=8m,uid=999,gid=999 \
        --publish 127.0.0.1::6379 "$redis_image" sh -c \
        'while [ ! -f /tmp/test.conf ]; do sleep 0.1; done; exec redis-server /tmp/test.conf')
    [[ "$stream_id" =~ ^[0-9a-f]{64}$ ]] || { printf 'Invalid stream fixture identity\n' >&2; exit 1; }
    printf 'bind 0.0.0.0\nprotected-mode yes\nrequirepass %s\nsave ""\nappendonly no\nmaxmemory 64mb\nmaxmemory-policy noeviction\n' "$stream_password" \
        | docker --context default exec -i "$stream_id" sh -c 'umask 077; cat > /tmp/test.next && mv /tmp/test.next /tmp/test.conf'
    stream_bound=$(docker --context default port "$stream_id" 6379/tcp)
    [[ "$stream_bound" =~ ^127\.0\.0\.1:([0-9]{1,5})$ ]] || { printf 'Invalid stream fixture port\n' >&2; exit 1; }
    fixture_environment+=("RESERVE_TEST_STREAMS_PORT=${BASH_REMATCH[1]}" "RESERVE_TEST_OUTBOX_MYSQL=1"
        "RESERVE_TEST_OUTBOX_REDIS=1" "RESERVE_TEST_OUTBOX_PASSWORD=$stream_password"
        "RESERVE_TEST_MAIL_REDIS=1" "RESERVE_TEST_MAIL_PASSWORD=$stream_password"
        "RESERVE_TEST_QR_REDIS=1" "RESERVE_TEST_QR_PASSWORD=$stream_password")
    stream_ready=false
    for ((attempt=0; attempt<30; attempt++)); do
        if [[ "$(REDISCLI_AUTH="$stream_password" docker --context default exec -e REDISCLI_AUTH "$stream_id" redis-cli ping 2>/dev/null)" == PONG ]]; then
            stream_ready=true
            break
        fi
        sleep 1
    done
    [[ "$stream_ready" == true ]] || { printf 'Isolated stream fixture unavailable\n' >&2; exit 1; }
fi
(
    cd -- "$repo_root/backend"
    env -i "${runtime_environment[@]}" "${fixture_environment[@]}" bash ./gradlew test --rerun --no-daemon --console=plain "${gradle_cache_options[@]}" "${gradle_filters[@]}"
) 2>&1 | env -i "${runtime_environment[@]}" \
    RESERVE_ISOLATED_REDACT_SECRETS="$stream_password:$fixture_root_password:$fixture_login_password:$fixture_admission_password:$fixture_capacity_password:$fixture_oauth_password:$fixture_mfa_password:$fixture_signup_password:$fixture_review_password:$fixture_financial_password:$fixture_auth_state_password:$fixture_feed_state_password" \
    awk 'BEGIN { n = split(ENVIRON["RESERVE_ISOLATED_REDACT_SECRETS"], secrets, ":") }
         { for (i = 1; i <= n; i++) gsub(secrets[i], "[redacted]"); print; fflush() }'

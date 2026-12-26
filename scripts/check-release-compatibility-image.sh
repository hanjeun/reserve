#!/usr/bin/env bash
set -euo pipefail

contracts=()
images=()
login_mfa=false
for argument in "$@"; do
  case "$argument" in
    --login-mfa) login_mfa=true ;;
    --business-plan=true) contracts+=(--business-plan --plan-badges-v2) ;;
    --profile-controls=true) contracts+=(--profile-controls) ;;
    --business-plan=false|--profile-controls=false) ;;
    --*) echo 'Invalid release compatibility option' >&2; exit 2 ;;
    *) images+=("$argument") ;;
  esac
done
# 필수 로그인 설정을 받기 시작하면 복구 이미지도 같은 정책을 강제해야 한다.
if [[ "$login_mfa" == true || -e /home/ubuntu/reserve-compat/login-mfa-v1 ]]; then
  contracts+=(--login-mfa)
fi
if [ "${#images[@]}" -eq 0 ]; then
  echo 'Actual release compatibility requires immutable image references' >&2
  exit 2
fi
for image in "${images[@]}"; do
  if [[ ! "$image" =~ ^([a-z0-9][a-z0-9._/-]*@)?sha256:[a-f0-9]{64}$ ]]; then
    echo 'Actual release compatibility refuses mutable image references' >&2
    exit 2
  fi
  # 기존 복구 이미지의 검사기는 라이브러리를 모두 풀어요. 라벨은 자원 한도에만 사용해요.
  loader=$(docker image inspect --format '{{index .Config.Labels "reserve.compat-loader"}}' "$image")
  if [[ "$loader" == nested-jar-v1 ]]; then
    memory=256m
    temporary=32m
  else
    memory=384m
    temporary=256m
  fi
  docker run --rm --pull=never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --pids-limit 64 --memory "$memory" --cpus 1 \
    --tmpfs "/tmp:rw,noexec,nosuid,size=$temporary" --entrypoint java "$image" \
    -Xmx96m -cp /opt/reserve/compat VerifyReleaseCompatibility /app.jar "${contracts[@]}"
done

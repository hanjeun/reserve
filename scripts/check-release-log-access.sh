#!/usr/bin/env bash
set -euo pipefail

if [[ "$#" != 2 ]]; then
  echo 'Expected candidate and recovery image references' >&2
  exit 2
fi

for image in "$@"; do
  [[ "$image" =~ ^([a-z0-9][a-z0-9._/-]*@)?sha256:[a-f0-9]{64}$ ]] || exit 2
done

for image in "$@"; do
  # 실제 앱 사용자로 기존 파일의 이어쓰기와 회전에 필요한 접근 권한만 조회한다.
  docker run --rm --pull=never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --pids-limit 16 --memory 32m \
    --mount type=bind,src=/var/log/reserve,dst=/var/log/reserve \
    --entrypoint sh "$image" -ec '
      test "$(id -u):$(id -g)" = "100:101"
      test -w /var/log/reserve
      test -x /var/log/reserve
      file=/var/log/reserve/app.log
      test ! -L "$file"
      if test -e "$file"; then
        test -f "$file"
        test -w "$file"
      fi
    ' || { echo 'Release image cannot use the shared application log' >&2; exit 1; }
done

#!/usr/bin/env bash
set -euo pipefail

contracts=()
images=()
for argument in "$@"; do
  case "$argument" in
    --business-plan=true) contracts+=(--business-plan --plan-badges-v2) ;;
    --profile-controls=true) contracts+=(--profile-controls) ;;
    --business-plan=false|--profile-controls=false) ;;
    --*) echo 'Invalid release compatibility option' >&2; exit 2 ;;
    *) images+=("$argument") ;;
  esac
done
if [ "${#images[@]}" -eq 0 ]; then
  echo 'Actual release compatibility requires immutable image references' >&2
  exit 2
fi
for image in "${images[@]}"; do
  if [[ ! "$image" =~ ^([a-z0-9][a-z0-9._/-]*@)?sha256:[a-f0-9]{64}$ ]]; then
    echo 'Actual release compatibility refuses mutable image references' >&2
    exit 2
  fi
  docker run --rm --pull=never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --pids-limit 64 --memory 384m --cpus 1 \
    --tmpfs /tmp:rw,noexec,nosuid,size=256m --entrypoint java "$image" \
    -Xmx96m -cp /opt/reserve/compat VerifyReleaseCompatibility /app.jar "${contracts[@]}"
done

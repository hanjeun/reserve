#!/usr/bin/env bash
# 열린 화면의 지연 로딩을 위해 현재·보존 릴리스의 원본 해시 자산만 이어받는다.
set -Eeuo pipefail

if [[ $# -eq 2 && "$1" == --check-build ]]; then
  STAGE=$(readlink -f "$2")
else
  [[ $# -eq 3 ]] || { echo 'Usage: preserve-frontend-assets.sh incoming release-root current-path | --check-build dist' >&2; exit 1; }
  RELEASE_ROOT=$(readlink -f "$2")
  STAGE=$(readlink -f "$1")
  [[ -d "$RELEASE_ROOT" && "$(dirname "$STAGE")" = "$RELEASE_ROOT" && "$(basename "$STAGE")" =~ ^\.incoming-[0-9a-f]{40}$ ]] || {
    echo 'Refusing an unexpected staging directory' >&2; exit 1;
  }
fi
[[ -d "$STAGE/assets" && ! -L "$STAGE/assets" ]] || exit 1
MANIFEST=reserve-assets.sha256

owned_records() {
  local directory=$1
  if [[ -f "$directory/$MANIFEST" && ! -L "$directory/$MANIFEST" ]]; then
    cat "$directory/$MANIFEST"
  else
    # 소유 목록이 없는 릴리스는 모든 자산을 원본으로 취급한다.
    (cd "$directory" && find assets -mindepth 1 -maxdepth 1 -type f -print0 | sort -z | xargs -0 -r sha256sum --binary)
  fi
}

validate_record() {
  local digest=$1 relative=$2 extra=$3 directory=$4 header
  [[ "$digest" =~ ^[0-9a-f]{64}$ && -z "$extra" ]] || {
    echo 'Invalid hashed asset manifest record' >&2; return 1;
  }
  # 메일 PDF 미리보기에 쓰는 해시 포함 PDFium 모듈만 허용한다.
  if [[ "$relative" =~ ^assets/pdfium-[A-Za-z0-9_-]{8,}\.wasm$ ]]; then
    [[ -f "$directory/$relative" && ! -L "$directory/$relative" ]] || return 1
    header=$(od -An -N8 -tx1 "$directory/$relative" | tr -d '[:space:]')
    [[ "$header" = 0061736d01000000 ]] || { echo 'Invalid PDFium WebAssembly header' >&2; return 1; }
  elif [[ ! "$relative" =~ ^assets/[A-Za-z0-9._-]+-[A-Za-z0-9_-]{8,}\.(js|css|woff2?|ttf|otf|png|jpe?g|webp|svg|gif|avif)$ ]]; then
    echo 'Invalid hashed asset manifest record' >&2; return 1
  fi
}

# 자산이 무한히 재상속되지 않도록 상속 전에 원본 소유 목록을 고정한다.
[[ ! -e "$STAGE/$MANIFEST" ]] || { echo 'Staging ownership manifest already exists' >&2; exit 1; }
OWN_RECORDS=$(owned_records "$STAGE")
[[ -n "$OWN_RECORDS" ]] || { echo 'Staged assets are empty' >&2; exit 1; }
while read -r digest relative extra; do
  relative=${relative#\*}
  validate_record "$digest" "$relative" "$extra" "$STAGE"
done <<< "$OWN_RECORDS"
if [[ $# -eq 2 ]]; then
  echo 'Built frontend asset manifest verified'
  exit 0
fi
printf '%s\n' "$OWN_RECORDS" > "$STAGE/$MANIFEST"

CURRENT=$(readlink -f "$3" 2>/dev/null || true)
SOURCES=()
if [[ -d "$CURRENT/assets" && "$(dirname "$CURRENT")" = "$RELEASE_ROOT" && "$(basename "$CURRENT")" =~ ^[0-9a-f]{40}$ ]]; then
  SOURCES+=("$CURRENT")
fi
CANDIDATES=$(find "$RELEASE_ROOT" -mindepth 1 -maxdepth 1 -type d \
  -regextype posix-extended -regex '.*/[0-9a-f]{40}' -printf '%T@ %p\n' | sort -rn)
while read -r modified directory; do
  [[ -n "$directory" && "$directory" != "$CURRENT" ]] || continue
  [[ "$(dirname "$directory")" = "$RELEASE_ROOT" && ! -L "$directory" ]] || exit 1
  [[ -d "$directory/assets" ]] || continue
  SOURCES+=("$directory")
  [[ ${#SOURCES[@]} -ge 2 ]] && break
done <<< "$CANDIDATES"

COPIED=0
for directory in "${SOURCES[@]}"; do
  [[ ! -L "$directory/assets" ]] || exit 1
  RECORDS=$(owned_records "$directory")
  [[ -n "$RECORDS" ]] || continue
  while read -r digest relative extra; do
    relative=${relative#\*}
    validate_record "$digest" "$relative" "$extra" "$directory"
    SOURCE="$directory/$relative"
    TARGET="$STAGE/$relative"
    [[ -f "$SOURCE" && ! -L "$SOURCE" ]] || exit 1
    ACTUAL=$(sha256sum --binary "$SOURCE"); [[ "${ACTUAL%% *}" = "$digest" ]] || {
      echo 'Retained asset digest mismatch' >&2; exit 1;
    }
    if [[ -e "$TARGET" || -L "$TARGET" ]]; then
      [[ -f "$TARGET" && ! -L "$TARGET" ]] || exit 1
      ACTUAL=$(sha256sum --binary "$TARGET"); [[ "${ACTUAL%% *}" = "$digest" ]] || {
        echo 'Same asset filename has different bytes; refusing overwrite' >&2; exit 1;
      }
    else
      cp -p -- "$SOURCE" "$TARGET"
      ACTUAL=$(sha256sum --binary "$TARGET"); [[ "${ACTUAL%% *}" = "$digest" ]] || exit 1
      COPIED=$((COPIED + 1))
    fi
  done <<< "$RECORDS"
done
echo "Retained hashed assets verified: $COPIED copied from ${#SOURCES[@]} releases"

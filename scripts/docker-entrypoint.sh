#!/bin/sh
set -eu

# Only gate service commands. Keep interactive shells and one-off tools independent.
is_service() {
  case "$1" in
    pnpm|npm)
      shift
      if [ "${1:-}" = run ]; then shift; fi
      case "${1:-}" in start|worker) return 0 ;; esac
      ;;
    next) [ "${2:-}" = start ] && return 0 ;;
    tsx) [ "${2:-}" = lib/worker/index.ts ] && return 0 ;;
    node) [ "${2:-} ${3:-} ${4:-}" = "--import tsx lib/worker/index.ts" ] && return 0 ;;
    sh|/bin/sh)
      case "${2:-}" in
        -c|-lc)
          case "${3:-}" in
            "pnpm start"|"pnpm worker"|"pnpm run start"|"pnpm run worker") return 0 ;;
          esac
          ;;
      esac
      ;;
  esac
  return 1
}

if [ "$#" -gt 0 ] && is_service "$@"; then
  case "${AUTO_MIGRATE-true}" in
    true|1) node /app/scripts/migrate-on-start.mjs ;;
    false|0) echo "[migrate] AUTO_MIGRATE=false，跳过启动迁移。" ;;
    *) echo "[migrate] AUTO_MIGRATE 必须为 true 或 false。" >&2; exit 1 ;;
  esac
fi

exec /usr/local/bin/docker-entrypoint.sh "$@"

# VaultOS: in a terminal, `agent` / `cursor-agent` first copy Cursor's own Microsoft 365 sign-ins (Teams, Outlook,
# Outlook calendar, signed in from Settings -> Connectors) into this folder's Cursor project, then start Cursor as
# usual. Interactive bash only: VaultOS's own `bash -lc` runs keep seeing the real binary.
if [ -n "${BASH_VERSION:-}" ]; then
  case $- in
    *i*) eval '
_vaultos_cursor_share() {
  [ -f /app/lib/cursor-share-cli.js ] && command -v node >/dev/null 2>&1 \
    && timeout 3 node /app/lib/cursor-share-cli.js >/dev/null 2>&1
  return 0
}
agent() { _vaultos_cursor_share; command agent "$@"; }
cursor-agent() { _vaultos_cursor_share; command cursor-agent "$@"; }
' ;;
  esac
fi

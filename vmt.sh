#!/usr/bin/env bash
#
# VMT setup and update helper.
#
# Usage:
#   ./vmt.sh setup [--tls]   Create .env (generated DB password), ask for the
#                            ports, and start the stack
#   ./vmt.sh update          Update to the latest release and restart
#   ./vmt.sh backup          Save a JSON backup to backups/
#   ./vmt.sh status          Show version, TLS state, container status, and health
#
# Flags:
#   setup --tls              Enable HTTPS; prompts for a domain, email, and
#                            the HTTP/HTTPS ports, or pass --domain and --email
#   update --no-backup       Skip the automatic backup before upgrading
#
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_DIR"

BACKUP_DIR="backups"
DEFAULT_PORT=8080
DEFAULT_TLS_PORT=443
HEALTH_TIMEOUT=120

log() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# True when version $1 is older than version $2 (dotted numbers)
version_older() {
  local IFS=.
  local -a old new
  read -ra old <<< "$1"
  read -ra new <<< "$2"
  local i o n
  for ((i = 0; i < ${#old[@]} || i < ${#new[@]}; i++)); do
    o="${old[i]:-0}"
    n="${new[i]:-0}"
    if ((10#$o < 10#$n)) 2>/dev/null; then return 0; fi
    if ((10#$o > 10#$n)) 2>/dev/null; then return 1; fi
  done
  return 1
}

# Pick the compose command: docker compose, docker-compose, or
# podman-compose / podman compose.
compose() {
  local files=(-f docker-compose.yml)
  if tls_enabled; then
    files+=(-f docker-compose.tls.yml)
  fi
  if docker compose version >/dev/null 2>&1; then
    docker compose "${files[@]}" "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "${files[@]}" "$@"
  elif command -v podman-compose >/dev/null 2>&1; then
    podman-compose "${files[@]}" "$@"
  elif podman compose version >/dev/null 2>&1; then
    podman compose "${files[@]}" "$@"
  else
    die "Docker or Podman Compose is required"
  fi
}

# The stack needs Docker or Podman (the compose step above picks one)
require_engine() {
  command -v docker >/dev/null 2>&1 || command -v podman >/dev/null 2>&1 \
    || die "Docker or Podman is required but not installed"
}

require() {
  command -v "$1" >/dev/null 2>&1 || die "$1 is required but not installed"
}

# TLS is on when .env sets TLS_DOMAIN or certs/ holds a certificate
tls_enabled() {
  if [ -f certs/fullchain.pem ] && [ -f certs/privkey.pem ]; then
    return 0
  fi
  grep -qE '^TLS_DOMAIN=.+' .env 2>/dev/null
}

# APP_PORT from the environment, else .env, else the default
app_port() {
  local port="${APP_PORT:-}"
  if [ -z "$port" ] && [ -f .env ]; then
    port="$(grep -E '^APP_PORT=' .env | tail -n 1 | cut -d= -f2 | tr -d '[:space:]')"
  fi
  printf '%s' "${port:-$DEFAULT_PORT}"
}

# APP_TLS_PORT from the environment, else .env, else the default
tls_port() {
  local port="${APP_TLS_PORT:-}"
  if [ -z "$port" ] && [ -f .env ]; then
    port="$(grep -E '^APP_TLS_PORT=' .env | tail -n 1 | cut -d= -f2 | tr -d '[:space:]')"
  fi
  printf '%s' "${port:-$DEFAULT_TLS_PORT}"
}

# Upsert KEY=VALUE in .env (portable in-place edit)
set_env() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  { grep -vE "^${key}=" .env 2>/dev/null || true; } > "$tmp"
  printf '%s=%s\n' "$key" "$value" >> "$tmp"
  mv "$tmp" .env
}

# Prompt for a port and store it in .env. The prompt shows the port in
# effect (.env or the built-in default); Enter keeps it. Custom ports
# suit hosts that forward ports at the network layer.
prompt_port() {
  local label="$1" key="$2" current="$3" answer
  read -r -p "${label} [${current}]: " answer || true
  [ -n "$answer" ] || return 0
  case "$answer" in
    *[!0-9]*) die "${label} must be a number" ;;
  esac
  if [ "$answer" -lt 1 ] || [ "$answer" -gt 65535 ]; then
    die "${label} must be between 1 and 65535"
  fi
  set_env "$key" "$answer"
}

# The database volume already exists when the stack ran before: Postgres
# reads its password only at first init, so a freshly generated one
# would not match and setup would lock itself out.
db_volume_exists() {
  local project vol
  project="${COMPOSE_PROJECT_NAME:-$(basename "$REPO_DIR")}"
  vol="${project}_pgdata"
  if command -v docker >/dev/null 2>&1; then
    docker volume ls -q 2>/dev/null | grep -qx "$vol"
  elif command -v podman >/dev/null 2>&1; then
    podman volume exists "$vol" 2>/dev/null
  fi
}

wait_healthy() {
  local url="http://127.0.0.1:$(app_port)/health"
  log "Waiting for the app to become healthy (up to ${HEALTH_TIMEOUT}s)..."
  local deadline=$((SECONDS + HEALTH_TIMEOUT))
  while [ "$SECONDS" -lt "$deadline" ]; do
    if curl -sf "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

# The version of the running app container, read from the VERSION file
# baked into the image. Empty when the stack is not running or the
# running image predates the version file.
running_version() {
  compose exec -T app cat /VERSION 2>/dev/null | tr -d '[:space:]' || true
}

# Print where the app is reachable, HTTPS when TLS is on
running_url() {
  if tls_enabled; then
    log "VMT is running: https://localhost:$(tls_port)"
    log "Plain HTTP (port $(app_port)) stays available for health checks"
  else
    log "VMT is running: http://localhost:$(app_port)"
  fi
}

cmd_setup() {
  local tls=0 domain="" email=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --tls)    tls=1 ;;
      --domain) domain="${2:?--domain needs a value}"; shift ;;
      --email)  email="${2:?--email needs a value}"; shift ;;
      *)        die "unknown option: $1 (run ./vmt.sh for usage)" ;;
    esac
    shift
  done

  require_engine
  require git
  require curl

  if [ ! -f .env ]; then
    if db_volume_exists; then
      # Keep the password the existing database volume was created with
      cat > .env <<EOF
# Generated by vmt.sh setup - edit as needed.
# The database volume already exists, so its password was set when it
# was first created (the default below). If that was not the default,
# set DB_PASSWORD to the password you use.
DB_PASSWORD=postgres
# APP_PORT=${DEFAULT_PORT}
EOF
      log "Created .env (existing database volume - default password)"
    else
      local password
      password="$(openssl rand -hex 16 2>/dev/null \
        || head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
      cat > .env <<EOF
# Generated by vmt.sh setup - edit as needed.
DB_PASSWORD=${password}
# APP_PORT=${DEFAULT_PORT}
EOF
      log "Created .env with a generated database password"
    fi
  else
    log ".env already exists - keeping it"
  fi

  if [ "$tls" -eq 1 ]; then
    if [ -z "$domain" ]; then
      read -r -p "Domain name the app will be reached at (e.g. vmt.example.com): " domain
    fi
    [ -n "$domain" ] || die "--tls needs a domain name"
    if [ -z "$email" ]; then
      read -r -p "Email for Let's Encrypt notices (optional, press Enter to skip): " email || true
    fi
    set_env TLS_DOMAIN "$domain"
    set_env TLS_EMAIL "$email"
    mkdir -p certs
  fi

  # Ports: the prompt shows the port in effect (.env or the default);
  # Enter keeps it, anything else is stored in .env.
  prompt_port "HTTP port" APP_PORT "$(app_port)"
  if [ "$tls" -eq 1 ]; then
    prompt_port "HTTPS port" APP_TLS_PORT "$(tls_port)"
    log "TLS enabled for $domain (HTTPS on port $(tls_port))"
    log "The domain must point at this machine, and port 80 there must"
    log "reach the HTTP port ($(app_port)) for Let's Encrypt — forward"
    log "port 80 to it or set the HTTP port to 80. If the first"
    log "certificate request fails, the app keeps serving plain HTTP"
    log "and retries next start."
  fi

  compose up --build -d

  if wait_healthy; then
    running_url
  else
    log "The app did not become healthy within ${HEALTH_TIMEOUT}s."
    log "Check the logs with: compose logs app"
    return 1
  fi
}

cmd_backup() {
  local quiet=0
  [ "${1:-}" = "--quiet" ] && quiet=1

  mkdir -p "$BACKUP_DIR"
  local file="${BACKUP_DIR}/vmt-backup-$(date +%Y-%m-%d).json"

  # Ask the backend inside the container for the backup. Going through
  # the container avoids the HTTPS redirect that nginx applies to plain
  # HTTP once TLS is on.
  compose exec -T app python -c \
    "import urllib.request, sys; sys.stdout.write(urllib.request.urlopen('http://127.0.0.1:8000/api/v1/backup/export').read().decode())" \
    > "$file" || { rm -f "$file"; die "backup request failed (is the app running?)"; }

  [ "$quiet" -eq 1 ] || log "Backup saved: $file"
}

cmd_update() {
  local backup=1
  case "${1:-}" in
    "")          ;;
    --no-backup) backup=0 ;;
    *)           die "unknown option: $1 (run ./vmt.sh for usage)" ;;
  esac

  require_engine
  require git
  require curl

  # Refuse to update a working tree with uncommitted changes
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    die "Working tree has uncommitted changes. Commit or stash them first."
  fi

  git fetch --tags --prune --quiet || die "git fetch failed - check your network"

  # Release check: the newest non-dev release tag (vX.Y.Z) compared
  # against the version of the RUNNING container, not the working tree
  # (the checkout can sit on a branch that is ahead of what is running).
  # When the running version already is that release (or newer) there is
  # nothing to do; when it is older, show the release and ask before acting.
  local latest cur
  latest="$(git tag -l 'v*' --sort=-v:refname | grep -v -- '-dev$' | head -n 1)"
  cur="$(running_version)"
  if [ -n "$latest" ]; then
    if [ -z "$cur" ]; then
      log "Running version unknown (stack not running or older image)"
      log "Latest release: $latest"
    elif [ "v$cur" = "$latest" ]; then
      log "Already up to date (version $cur) - nothing to do"
      return 0
    elif version_older "${latest#v}" "$cur"; then
      log "Version $cur is newer than the latest release (${latest#v}) - nothing to do"
      return 0
    else
      # A newer release exists: show it, then ask before doing anything.
      log "Latest release: $latest (you are on $cur)"
    fi
    local notes
    notes="$(git show "$latest:CHANGELOG.md" 2>/dev/null | \
      awk '/^## \['"v?${latest#v}"'\]/ {flag=1; next} /^## \[/ && flag {exit} flag')"
    if [ -n "$notes" ]; then
      log ""
      log "$notes"
    fi
    if [ -z "$cur" ]; then
      log "The running version is unknown, so the comparison above may not apply."
    fi
    local answer=""
    read -r -p "Proceed with the update? [y/N] " answer || true
    case "$answer" in
      [yY]|[yY][eE][sS]) ;;
      *) log "Update cancelled"; return 0 ;;
    esac
  fi

  # Move to main (quietly - which branch we sit on is an implementation
  # detail) and pull; if HEAD did not move there is nothing to rebuild.
  local on_branch before after
  on_branch="$(git symbolic-ref --short --quiet HEAD 2>/dev/null || true)"
  if [ "$on_branch" != "main" ]; then
    git checkout --quiet main || die "could not switch to the main branch"
  fi
  before="$(git rev-parse HEAD)"
  git pull --ff-only --quiet || die "git pull failed - resolve the conflict and try again"
  after="$(git rev-parse HEAD)"

  if [ "$before" = "$after" ]; then
    # HEAD did not move, but the running stack can still lag the checkout
    # (the tree was pulled earlier without recreating the containers, or
    # the running image predates the VERSION file). Skip only when the
    # running container already matches the checkout; otherwise rebuild.
    local run_ver
    run_ver="$(running_version)"
    if [ -n "$run_ver" ] && [ "v$run_ver" = "v$(cat VERSION)" ]; then
      log "Already up to date (version $run_ver) - nothing to do"
      return 0
    fi
    log "The running stack does not match the checkout (running version: ${run_ver:-unknown}) - rebuilding"
  fi

  if [ "$backup" -eq 1 ]; then
    if cmd_backup --quiet; then
      log "Backup saved: ${BACKUP_DIR}/vmt-backup-$(date +%Y-%m-%d).json"
    else
      log "WARNING: backup failed - continuing with the update anyway"
    fi
  fi

  compose up --build -d --force-recreate

  if wait_healthy; then
    log "Updated to version $(cat VERSION)"
    running_url
  else
    log "The app did not become healthy within ${HEALTH_TIMEOUT}s."
    log "Check the logs with: compose logs app"
    return 1
  fi
}

# One "status|ports" line for a compose service; empty when the stack
# is not running or no engine can report it. Both docker compose and
# podman-compose label their containers with com.docker.compose.service.
service_line() {
  local svc="$1" line=""
  if command -v docker >/dev/null 2>&1; then
    line="$(docker ps --filter "label=com.docker.compose.service=$svc" \
      --format '{{.Status}}|{{.Ports}}' 2>/dev/null | head -n 1)"
  fi
  if [ -z "$line" ] && command -v podman >/dev/null 2>&1; then
    line="$(podman ps --filter "label=com.docker.compose.service=$svc" \
      --format '{{.Status}}|{{.Ports}}' 2>/dev/null | head -n 1)"
  fi
  printf '%s' "$line"
}

cmd_status() {
  command -v docker >/dev/null 2>&1 || command -v podman >/dev/null 2>&1 \
    || die "Docker or Podman is required but not installed"

  local tls_line url
  if tls_enabled; then
    local domain
    domain="$(grep -E '^TLS_DOMAIN=' .env 2>/dev/null | tail -n 1 | cut -d= -f2)"
    if [ -n "$domain" ]; then
      tls_line="enabled (domain: $domain)"
    else
      tls_line="enabled (certificate in certs/)"
    fi
    url="https://localhost:$(tls_port)"
  else
    tls_line="disabled"
    url="http://localhost:$(app_port)"
  fi

  # Report the version of the running container when we can read it;
  # the working tree version only describes the checkout, not what runs.
  local running_ver app_line
  running_ver="$(running_version)"
  if [ -n "$running_ver" ]; then
    printf 'Vehicle Maintenance Tracker %s (running)\n\n' "$running_ver"
  elif [ -n "$(service_line app)" ]; then
    printf 'Vehicle Maintenance Tracker unknown (older image, running)\n\n'
  else
    printf 'Vehicle Maintenance Tracker %s (not running)\n\n' "$(cat VERSION)"
  fi
  printf '  %-8s %s\n' "TLS" "$tls_line"
  printf '  %-8s %s\n' "URL" "$url"
  if curl -sf "http://127.0.0.1:$(app_port)/health" >/dev/null 2>&1; then
    printf '  %-8s %s\n' "Health" "OK"
  else
    printf '  %-8s %s\n' "Health" "UNREACHABLE"
  fi

  printf '\n  %-8s %-24s %s\n' "SERVICE" "STATUS" "PORTS"
  local svc line status ports
  for svc in app db; do
    line="$(service_line "$svc")"
    if [ -n "$line" ]; then
      status="${line%%|*}"
      ports="${line#*|}"
    else
      status="not running"
      ports="-"
    fi
    printf '  %-8s %-24s %s\n' "$svc" "$status" "$ports"
  done
}

usage() {
  cat <<'EOF'
VMT setup and update helper.

Usage:
  ./vmt.sh setup [--tls]   Create .env (generated DB password), ask for the
                           ports, and start the stack
  ./vmt.sh update          Update to the latest release and restart
  ./vmt.sh backup          Save a JSON backup to backups/
  ./vmt.sh status          Show version, TLS state, container status, and health

Flags:
  setup --tls              Enable HTTPS; prompts for a domain, email, and
                           the HTTP/HTTPS ports, or pass --domain and --email
  update --no-backup       Skip the automatic backup before upgrading
EOF
}

main() {
  case "${1:-}" in
    setup)  cmd_setup "${@:2}" ;;
    update) cmd_update "${@:2}" ;;
    backup) cmd_backup ;;
    status) cmd_status ;;
    *)      usage; exit 1 ;;
  esac
}

main "$@"
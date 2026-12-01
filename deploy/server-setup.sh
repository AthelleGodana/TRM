#!/usr/bin/env bash
# Sets up and (re)deploys Transtrack on a fresh Ubuntu server, published
# through the Cloudflare Tunnel in docker-compose.cloudflare.yml.
# Safe to run again: every step checks what is already done.
#
#   curl -fsSL <raw url of this file> -o server-setup.sh   (or scp it)
#   sudo bash server-setup.sh
#
# First run (phase A) installs Docker and git, creates a read-only GitHub
# deploy key and prints it, then stops: add the key to the repository
# (GitHub -> Settings -> Deploy keys, "Allow write access" unticked).
# Next run (phase B) clones the repo into /opt/transtrack, checks
# /opt/transtrack/.env (copy .env.production there) and starts the stack.
set -euo pipefail

REPO_SSH="${REPO_SSH:-git@github.com:AthelleGodana/TRM.git}"
BRANCH="${BRANCH:-feature/transtrack-saas}"
APP_DIR="${APP_DIR:-/opt/transtrack}"
KEY=/root/.ssh/transtrack_deploy
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.cloudflare.yml)

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo." >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

# ── Phase A: packages and deploy key ─────────────────────────────────────
if ! command -v docker >/dev/null 2>&1; then
  step "Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker >/dev/null
if ! command -v git >/dev/null 2>&1; then
  step "Installing git"
  apt-get update -qq && apt-get install -y -qq git
fi

mkdir -p /root/.ssh && chmod 700 /root/.ssh
if [ ! -f "$KEY" ]; then
  step "Creating GitHub deploy key"
  ssh-keygen -t ed25519 -N "" -C "transtrack-server-deploy" -f "$KEY" >/dev/null
fi
if ! grep -q "transtrack_deploy" /root/.ssh/config 2>/dev/null; then
  cat >> /root/.ssh/config <<EOF
Host github.com
  IdentityFile $KEY
  IdentitiesOnly yes
EOF
  chmod 600 /root/.ssh/config
fi
ssh-keyscan -t ed25519 github.com 2>/dev/null >> /root/.ssh/known_hosts
sort -u -o /root/.ssh/known_hosts /root/.ssh/known_hosts

if ! ssh -o BatchMode=yes -T git@github.com 2>&1 | grep -q "successfully authenticated"; then
  step "Add this deploy key to GitHub, then run this script again"
  echo "Repository -> Settings -> Deploy keys -> Add deploy key (read-only):"
  echo
  cat "$KEY.pub"
  echo
  exit 2
fi

# ── Phase B: code, settings, start ───────────────────────────────────────
if [ -d "$APP_DIR/.git" ]; then
  step "Updating code"
  git -C "$APP_DIR" fetch --quiet origin
  git -C "$APP_DIR" checkout --quiet "$BRANCH"
  git -C "$APP_DIR" pull --quiet --ff-only origin "$BRANCH"
else
  step "Cloning $REPO_SSH ($BRANCH) into $APP_DIR"
  git clone --quiet --branch "$BRANCH" "$REPO_SSH" "$APP_DIR"
fi
cd "$APP_DIR"

if [ ! -f .env ]; then
  echo "Missing $APP_DIR/.env. Copy .env.production from your PC there, then run again." >&2
  exit 3
fi
chmod 600 .env
grep -qE '^CLOUDFLARE_TUNNEL_TOKEN=.{20,}' .env || { echo ".env: CLOUDFLARE_TUNNEL_TOKEN is not set." >&2; exit 3; }
grep -qE '^NODE_ENV=production' .env || { echo ".env: NODE_ENV must be production." >&2; exit 3; }

step "Building and starting (first build takes several minutes)"
"${COMPOSE[@]}" up -d --build --remove-orphans

step "Nightly database backup (02:00, keeps 14 days in /var/backups)"
mkdir -p /var/backups
cat > /etc/cron.d/transtrack-backup <<'EOF'
SHELL=/bin/sh
0 2 * * * root docker exec shuttle_postgres pg_dump -U postgres -Fc shuttle_db > /var/backups/transtrack-$(date +\%F).dump && find /var/backups -name 'transtrack-*.dump' -mtime +14 -delete
EOF
chmod 644 /etc/cron.d/transtrack-backup

step "Status"
sleep 20
"${COMPOSE[@]}" ps
echo
"${COMPOSE[@]}" logs --tail 15 cloudflared
echo
echo "Done. The site is served at your tunnel hostname once cloudflared shows 'Registered tunnel connection'."

#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: docker is not installed."
  exit 1
fi

if [ ! -f .env ]; then
  cp .env.example .env
  if command -v openssl >/dev/null 2>&1; then
    RAND_JWT=$(openssl rand -hex 32)
    RAND_MYSQL=$(openssl rand -hex 16)
    RAND_ROOT=$(openssl rand -hex 16)
    sed -i.bak "s/replace_with_a_long_random_secret_at_least_32_chars/${RAND_JWT}/" .env
    sed -i.bak "s/replace_with_strong_mysql_password/${RAND_MYSQL}/" .env
    sed -i.bak "s/replace_with_strong_mysql_root_password/${RAND_ROOT}/" .env
    rm -f .env.bak
    echo "Created .env with auto-generated JWT_SECRET and MySQL passwords."
  else
    echo "Created .env from .env.example. Please update JWT_SECRET and MySQL passwords before production use."
  fi
fi

mkdir -p data uploads mysql-data

if grep -Eq '^CLOUDFLARE_TUNNEL_TOKEN=.+$' .env; then
  docker compose --profile tunnel up -d --build
else
  docker compose up -d --build
fi
echo "Backend & MySQL deployed. Waiting for health check..."
sleep 6
curl -fsS "http://127.0.0.1:${PORT:-3000}/health" && echo ""

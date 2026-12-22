#!/bin/sh
# Dev database bootstrap (runs once, on an empty data directory). Production applies the same SQL files to Supabase.
set -eu
for f in $(ls /migrations/*.sql | sort); do
  echo "applying $f"
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f "$f"
done
# The migrations create app_api without a password. Set it here, from the environment, never in SQL files.
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v pw="$APP_API_PASSWORD" <<'SQL'
ALTER ROLE app_api WITH LOGIN PASSWORD :'pw';
SQL

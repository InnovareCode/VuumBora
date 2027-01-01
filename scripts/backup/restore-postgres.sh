#!/bin/sh
# Restaura um backup do VuumBora num banco de DESTINO.
#
#   TARGET_DATABASE_URL=postgres://.../vuumbora_restaurado \
#   [BACKUP_PASSPHRASE=...] sh scripts/backup/restore-postgres.sh <arquivo.dump|.dump.enc>
#
# O destino tem de existir e estar VAZIO. O script recusa restaurar por cima de um
# banco que ja tem tabelas, a menos que FORCE=1: o erro mais caro desta operacao e
# restaurar no banco de producao achando que era o de teste.
set -eu

ARQ="${1:?uso: restore-postgres.sh <arquivo.dump|.dump.enc>}"
: "${TARGET_DATABASE_URL:?TARGET_DATABASE_URL nao definida}"
[ -f "$ARQ" ] || { echo "arquivo nao existe: $ARQ" >&2; exit 1; }

EXISTENTES=$(psql "$TARGET_DATABASE_URL" -Atc "select count(*) from information_schema.tables where table_schema='public'")
if [ "$EXISTENTES" != "0" ] && [ "${FORCE:-0}" != "1" ]; then
  echo "destino ja tem $EXISTENTES tabela(s) em public. Recusado. Use FORCE=1 se tiver certeza." >&2
  exit 1
fi

TMP=""
LISTA="$(mktemp)"
cleanup() { rm -f "$LISTA"; if [ -n "$TMP" ]; then rm -f "$TMP"; fi; }
trap cleanup EXIT

case "$ARQ" in
  *.enc)
    : "${BACKUP_PASSPHRASE:?arquivo cifrado: defina BACKUP_PASSPHRASE}"
    TMP="$(mktemp)"
    PASS="$BACKUP_PASSPHRASE" openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
      -pass env:PASS -in "$ARQ" -out "$TMP"
    ARQ="$TMP"
    ;;
esac

# Os privilegios do dump citam este papel: ele tem de existir antes. Nasce sem LOGIN, como na migracao 0012;
# a senha e o LOGIN voltam com scripts/ativar-papel-api.mjs.
psql "$TARGET_DATABASE_URL" -q -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
    CREATE ROLE vuumbora_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END $$;
SQL
# O privilegio padrao (tabelas futuras) cita o DONO antigo, que pode nao existir aqui: sai da lista e volta no fim.
pg_restore --list "$ARQ" | grep -v ' DEFAULT ACL ' >"$LISTA"

START=$(date +%s)
if [ "${FORCE:-0}" = "1" ]; then
  pg_restore --no-owner --use-list="$LISTA" --clean --if-exists --single-transaction \
    --dbname="$TARGET_DATABASE_URL" "$ARQ"
else
  pg_restore --no-owner --use-list="$LISTA" --exit-on-error --single-transaction \
    --dbname="$TARGET_DATABASE_URL" "$ARQ"
fi
# Igual a migracao 0012. CONNECT e do banco, nao do conteudo, e por isso nao vem no dump.
psql "$TARGET_DATABASE_URL" -q -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO vuumbora_api', current_database()); END $$;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO vuumbora_api;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO vuumbora_api;
SQL
echo "[restore] ok em $(( $(date +%s) - START ))s"

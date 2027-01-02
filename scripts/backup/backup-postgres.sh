#!/bin/sh
# Backup do Postgres do VuumBora: dump -> verificacao -> cifra -> envio externo -> retencao.
#
# Rodar:  DATABASE_URL=postgres://... sh scripts/backup/backup-postgres.sh
# Em producao roda sozinho, 1x por dia, no servico `vuumbora-backup` (ver
# scripts/backup/Dockerfile e docs/backup-e-restauracao.md).
#
# Variaveis:
#   DATABASE_URL         obrigatoria. String de conexao do banco a copiar.
#   BACKUP_DIR           onde guardar a copia local (padrao: ./backups)
#   BACKUP_PASSPHRASE    OBRIGATORIA: cifra o arquivo (AES-256) antes de sair do
#                        servidor. O banco tem dado pessoal (LGPD); sem ela o
#                        script RECUSA rodar (ver docs/backup-e-restauracao.md).
#   RCLONE_REMOTE        opcional. Destino externo, ex.: r2:vuumbora-backups/postgres
#                        (o remote e configurado por RCLONE_CONFIG_* no ambiente).
#   RETENTION_DAYS       dias de copias mantidas, local e remoto (padrao: 14)
#   HEALTHCHECK_URL      opcional. URL de monitor externo tipo "dead-man switch"
#                        (healthchecks.io): pingamos no fim; se um dia o ping nao
#                        chegar, o servico avisa o dono.
#
# Falha alto: qualquer etapa que der errado encerra com codigo != 0 e NAO pinga o
# healthcheck de sucesso (pinga /fail se a URL existir).
set -eu
# O dump fica em texto aberto ate ser cifrado: so o dono do processo le.
umask 077

: "${DATABASE_URL:?DATABASE_URL nao definida}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE nao definida -- backup sem cifra nao e permitido (dado pessoal/LGPD). Defina a frase na aba Ambiente do servico vuumbora-backup no Easypanel (ver docs/backup-e-restauracao.md secao 5) e, para rodar manual, exporte a mesma variavel.}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BASE="vuumbora-${STAMP}"
DUMP="${BACKUP_DIR}/${BASE}.dump"

mkdir -p "$BACKUP_DIR"

ping_fail() {
  if [ -n "${HEALTHCHECK_URL:-}" ]; then
    curl -fsS -m 10 --retry 3 "${HEALTHCHECK_URL%/}/fail" >/dev/null 2>&1 || true
  fi
}
# shellcheck disable=SC2154
trap 'rc=$?; if [ $rc -ne 0 ]; then echo "[backup] FALHOU (codigo $rc)" >&2; rm -f "$DUMP" "$DUMP.enc"; ping_fail; fi' EXIT

echo "[backup] $(date -u +%H:%M:%SZ) pg_dump -> ${DUMP}"
START=$(date +%s)
# custom format: comprimido, permite restaurar tabela a tabela. Sem dono: a
# restauracao nao pode depender de o usuario de producao existir no destino. COM privilegios: sem eles
# o banco restaurado deixa a API (papel vuumbora_api) sem acesso e abre ao PUBLIC as funcoes restritas.
# BACKUP_USE_PGENV=1 (o servico define): conexao por PG*, e nao por argumento, que `ps` mostra.
if [ "${BACKUP_USE_PGENV:-}" = "1" ]; then
  pg_dump --format=custom --no-owner --file="$DUMP"
else
  pg_dump --format=custom --no-owner --file="$DUMP" "$DATABASE_URL"
fi

# Um dump que nao le de volta nao e backup. pg_restore --list percorre o arquivo todo.
pg_restore --list "$DUMP" >/dev/null
SIZE=$(wc -c <"$DUMP" | tr -d ' ')
if [ "$SIZE" -lt 1024 ]; then
  echo "[backup] dump suspeito de pequeno (${SIZE} bytes)" >&2
  exit 1
fi

OUT="${DUMP}.enc"
PASS="$BACKUP_PASSPHRASE" openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
  -pass env:PASS -in "$DUMP" -out "$OUT"
rm -f "$DUMP"

if [ -n "${RCLONE_REMOTE:-}" ]; then
  echo "[backup] enviando para ${RCLONE_REMOTE}"
  rclone copyto "$OUT" "${RCLONE_REMOTE%/}/$(basename "$OUT")"
  # Confere que chegou do outro lado, nao so que o comando saiu com 0.
  rclone lsl "${RCLONE_REMOTE%/}/$(basename "$OUT")" >/dev/null
  rclone delete "${RCLONE_REMOTE%/}" --min-age "${RETENTION_DAYS}d" --include "vuumbora-*.dump*"
else
  echo "[backup] AVISO: RCLONE_REMOTE vazio, a copia ficou so neste servidor" >&2
fi

# Retencao local
find "$BACKUP_DIR" -maxdepth 1 -name 'vuumbora-*.dump*' -mtime "+${RETENTION_DAYS}" -exec rm -f {} \;

ELAPSED=$(( $(date +%s) - START ))
echo "[backup] ok: $(basename "$OUT") $(wc -c <"$OUT" | tr -d ' ') bytes em ${ELAPSED}s"

if [ -n "${HEALTHCHECK_URL:-}" ]; then
  curl -fsS -m 10 --retry 3 "$HEALTHCHECK_URL" >/dev/null
fi

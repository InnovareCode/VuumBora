#!/bin/sh
# Entrypoint do serviço de backup: confere o ambiente mínimo e sobe o processo Node
# (apps/backup/dist/main.js) em primeiro plano. Ele é quem decide, a cada "tick", se roda a
# rotina antiga (script shell de sempre) ou a nova (Google Drive por OAuth) — nunca as duas
# (docs/contrato-admin-backup.md, `src/scheduler.ts`). Por isso não há mais `crond` aqui: as
# duas rotinas disputando a mesma hora era exatamente o jeito de duplicar a cópia do dia.
set -eu

: "${DATABASE_URL:?DATABASE_URL não definida}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE não definida -- defina na aba Ambiente deste serviço (ver docs/backup-e-restauracao.md) antes de subir. Sem ela a rotina antiga (que continua sendo a rotina até o dono configurar e ligar a nova no painel) não roda.}"

echo "[backup] subindo o serviço (rotina antiga e nova decididas a cada tick — ver docs/contrato-admin-backup.md)"
exec node /app/dist/main.js

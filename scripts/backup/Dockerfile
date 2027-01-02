# syntax=docker/dockerfile:1
#
# Serviço `vuumbora-backup`. Contexto de build = raiz do repositório (mesmo padrão dos
# outros Dockerfiles do monorepo — ver apps/api/Dockerfile para a explicação completa do
# porquê de não usar a detecção automática do Easypanel).
# No Easypanel: serviço "App", fonte Github, Dockerfile Path = scripts/backup/Dockerfile,
# contexto = raiz do repositório.
# Local: docker build -f scripts/backup/Dockerfile -t vuumbora-backup .   (rodar da raiz)
#
# Desde docs/contrato-admin-backup.md, este serviço tem DOIS agendadores que viraram UM só:
# a rotina antiga (script shell, cron, `rclone`) e a nova (apps/backup, Node, Google Drive
# por OAuth) — `src/scheduler.ts` decide qual roda a cada "tick" (nunca as duas: ver
# `decideMode`, testado em apps/backup/test/orchestration.integration.test.ts). Por isso o
# `crond` que existia aqui SAIU: quem dispara `backup-postgres.sh` agora é o próprio processo
# Node, na mesma hora fixa de sempre (06:00 UTC), via `spawn` — o script em si não mudou uma
# linha (`scripts/backup/backup-postgres.sh`), só quem o chama.
#
# Base final continua `postgres:18-alpine` pelo mesmo motivo de sempre: cliente `pg_dump`/
# `pg_restore`/`psql` na MESMA versão major do servidor (cliente mais novo lê servidor mais
# antigo, o contrário falha) — o servidor de banco em si NUNCA sobe neste contêiner.
# Acrescenta `nodejs`/`npm` do próprio repositório apk do Alpine (mesma origem/arquitetura
# da imagem base, evita o risco de copiar um binário Node de outra distribuição Alpine com
# libs incompatíveis). NÃO TESTADO NESTA MÁQUINA (sem Docker aqui) — conferir que
# `apk add nodejs` resolve para uma versão >=20 na primeira build real (ver
# docs/backup-e-restauracao.md, seção de verificação pós-deploy).

# ---------- Stage 1: build do serviço novo (TypeScript -> dist/) ----------
FROM node:22-alpine AS build
WORKDIR /repo

COPY package.json package-lock.json ./
COPY apps/backup/package.json apps/backup/package.json
RUN npm ci --ignore-scripts

COPY tsconfig.base.json ./
COPY apps/backup apps/backup

RUN npm run build --workspace @vuumbora/backup

# ---------- Stage 2: dependências de produção (sem devDependencies) ----------
FROM node:22-alpine AS prod-deps
WORKDIR /repo

COPY package.json package-lock.json ./
COPY apps/backup/package.json apps/backup/package.json
RUN npm ci --omit=dev --ignore-scripts

# ---------- Stage 3: runtime (postgres:18-alpine + Node + a rotina antiga) ----------
FROM postgres:18-alpine

RUN apk add --no-cache nodejs npm rclone curl openssl tzdata

# Rotina antiga: script inalterado, chamado pelo scheduler do serviço novo (ver comentário
# no topo). `restore-postgres.sh`/`drill-restore.sh` continuam aqui para uso manual do
# operador (docs/backup-e-restauracao.md) — não são chamados pelo serviço.
WORKDIR /opt/backup
COPY scripts/backup/backup-postgres.sh scripts/backup/restore-postgres.sh scripts/backup/drill-restore.sh ./
RUN chmod +x ./*.sh

# Serviço novo (Node). Só `node_modules` de produção (`pg`) + o `dist/` compilado.
WORKDIR /app
COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=prod-deps /repo/apps/backup/package.json ./package.json
COPY --from=build /repo/apps/backup/dist ./dist

COPY scripts/backup/entrypoint.sh /opt/backup/entrypoint.sh
RUN chmod +x /opt/backup/entrypoint.sh

# 06:00 UTC = 03:00 em Natal (UTC-3), horário de menor uso — mesmo horário de sempre,
# agora lido por `src/policy.ts` (LEGACY_SLOT_UTC_HOUR) em vez do `BACKUP_CRON` do crond.
ENV BACKUP_DIR=/backups \
    BACKUPS_DIR=/backups \
    RETENTION_DAYS=14

VOLUME ["/backups"]
# O container não expõe porta nenhuma (sem servidor HTTP).
ENTRYPOINT ["/opt/backup/entrypoint.sh"]

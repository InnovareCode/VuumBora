# syntax=docker/dockerfile:1
#
# Build de `apps/api` (Fastify + TypeScript) dentro do monorepo npm
# workspaces. Mesma lógica do Dockerfile de `apps/site` (ver lá o porquê de
# não usar a detecção automática do Easypanel): o build roda a partir da
# raiz do repositório, mas a imagem final só carrega o necessário para
# rodar o servidor Node já compilado — sem TypeScript, sem devDependencies.
#
# apps/api DEPENDE de packages/domain (import real em 7 arquivos de
# src/trips e src/dispatch — ver apps/api/package.json). Até 27/11/2026 não
# dependia; passou a depender e este Dockerfile não foi atualizado — passava
# aqui (sem Docker) e no CI (que roda `npm run build` da RAIZ do repositório,
# onde o npm workspaces já resolve o link) e só quebrava no Easypanel, 6 dias
# sem ninguém notar porque nenhum dos dois `npm run build` que davam sinal
# verde passa por este Dockerfile. Por isso packages/domain precisa entrar
# no contexto do estágio de build, onde o `npm ci` cria o link do workspace.
#
# packages/domain não tem `dist/`: `main`/`types` apontam direto para
# `src/*.ts` — é assim que o Metro (apps/passenger, apps/driver) e o `tsc`
# (tipos) sempre consumiram, e o build acima já resolve os tipos assim, sem
# mudar nada do pacote. Mas o `dist/*.js` que o tsc gera para apps/api
# continua com `import ... from '@vuumbora/domain'` como especificador
# solto — em runtime (estágio 3, `node dist/server.js`, SEM tsx/ts-node) o
# Node teria de resolver e EXECUTAR o `.ts` bruto, o que depende do "type
# stripping" nativo (versão do Node) E do pacote ganhar "type":"module" (sem
# isso o Node lê o `.ts` como CommonJS por padrão e quebra no primeiro
# `export`) — testado, e optamos por não depender disso nem mudar
# packages/domain (usado por Metro e pelos testes de outros workspaces).
# Em vez disso, o próprio build AQUI compila só o ponto de entrada que a API
# usa (a raiz do pacote — nenhum arquivo de apps/api importa `/passenger`
# nem `/driver`) para JavaScript comum (CommonJS), e a imagem final usa esse
# JS no lugar do link de workspace. Um módulo ESM (apps/api) importando um
# pacote CommonJS funciona nativamente no Node, sem flag — interoperabilidade
# estável desde o Node 12, não depende de versão recente nem de feature
# experimental.
#
# No Easypanel, no serviço `vuumbora-backend`: método "Dockerfile",
# Caminho do Dockerfile = apps/api/Dockerfile, Caminho de build/contexto =
# raiz do repositório. Ver docs/lista-de-espera.md.
# Local: docker build -f apps/api/Dockerfile -t vuumbora-api .   (rodar da raiz)

# ---------- Stage 1: build (TypeScript -> dist/) ----------
FROM node:22-alpine AS build
WORKDIR /repo

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/domain/package.json packages/domain/package.json
RUN npm ci --ignore-scripts

COPY tsconfig.base.json ./
COPY packages/domain packages/domain
COPY apps/api apps/api

RUN npm run build --workspace @vuumbora/api

# Compila só a raiz de @vuumbora/domain para JS (CommonJS) — ver o comentário
# grande no topo do arquivo sobre por que isso existe em vez de levar o
# pacote como está (.ts cru) para a imagem final.
RUN npx tsc packages/domain/src/index.ts \
      --outDir /domain-dist --rootDir packages/domain/src \
      --module commonjs --moduleResolution node --target es2022 \
      --esModuleInterop --skipLibCheck --declaration false --strict \
      --ignoreDeprecations 6.0 \
 && printf '{"name":"@vuumbora/domain","version":"0.0.0","private":true,"main":"index.js"}' \
      > /domain-dist/package.json

# ---------- Stage 2: dependências de produção (sem devDependencies) ----------
FROM node:22-alpine AS prod-deps
WORKDIR /repo

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/domain/package.json packages/domain/package.json
RUN npm ci --omit=dev --ignore-scripts

# ---------- Stage 3: runtime ----------
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=prod-deps /repo/apps/api/package.json ./package.json
COPY --from=build /repo/apps/api/dist ./dist
COPY apps/api/migrations ./migrations
COPY apps/api/scripts ./scripts
# Logo do e-mail (lib/mail-brand.ts resolve `../../assets/logo-vuumbora.png` a partir de
# dist/lib/*.js, ou seja, duas pastas acima de `dist` — aqui, `/app`).
COPY apps/api/assets ./assets
# node_modules/@vuumbora/domain veio do npm ci acima como link de workspace (para
# packages/domain, que esta imagem final nem tem) — troca pelo JS já compilado no
# estágio 1 (ver o comentário grande no topo do arquivo).
RUN rm -rf node_modules/@vuumbora/domain
COPY --from=build /domain-dist ./node_modules/@vuumbora/domain

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3000/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server.js"]

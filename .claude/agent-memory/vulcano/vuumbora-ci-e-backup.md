---
name: vuumbora-ci-e-backup
description: CI do GitHub (jobs, status atual) e backup/restauracao do Postgres do VuumBora, e as armadilhas que apareceram ao provar coisas sem Docker nesta maquina.
metadata:
  type: project
---

`.github/workflows/ci.yml`: jobs `check` (fronteiras, contexto docker, typecheck, testes de
domain/api-client/ui/admin/passenger, export guard de identidade dos apps), `api` (build, migra,
sobe e bate /healthz, testes — HA script `test` em apps/api desde pelo menos 03/12/2026, isto
ficou velho: a nota antiga dizia "nao existe script test"), `docker-build` (ver F08 abaixo, 1 job
novo de 03/12/2026), `backup-drill`, gate `ci-ok`. **Esta ATIVO** (protecao de branch exige
`ci-ok`) — a nota antiga "preparado, nao ativado" ficou velha, nao confiar nela.

## F08 (03/12/2026): Docker nunca provava a imagem, só o `npm run build` da raiz

`apps/api/src` passou a importar `@vuumbora/domain` no commit `1a490e2` (27/11/2026) — 7 arquivos
em `src/trips` e `src/dispatch`. O Dockerfile (`apps/api/Dockerfile` e `Dockerfile.worker`) **não
foi atualizado**: continuava só copiando `apps/api` pro contexto, sem `packages/domain`. O build
quebrava (`TS2307`) **só no Easypanel** — 6 dias sem ninguém notar, porque os dois lugares que
davam sinal verde (`npm run check`/`npm run build` aqui nesta máquina, e o job `api` do CI) rodam
`npm run build --workspace @vuumbora/api` da **RAIZ** do monorepo, onde o `npm workspaces` já
resolveu o link — mascarando exatamente a dependência que o Dockerfile (contexto filtrado) não
tinha. Mesma classe de erro do incidente de 19/11/2026 com `apps/site` (documentado no topo de
`scripts/check-docker-context.mjs`), só que aquele site era Next.js e foi substituído por um site
estático em 20/11 — o guard daquele script confere COPY vs `.dockerignore`, **não** "o Dockerfile
copia tudo que o código importa".

**Correção (não toca `packages/domain`):**
1. Declarar a dependência de workspace: `apps/api/package.json` ganha `"@vuumbora/domain": "*"`
   (e o `package-lock.json` precisa do mesmo mirror manual na seção `apps/api` — `npm ci` recusa
   se os dois não baterem).
2. `COPY packages/domain/package.json` + depois `COPY packages/domain` no estágio de build, **nos
   dois estágios que rodam `npm ci`** (build e prod-deps) — sem isso `npm ci` nem resolve o
   workspace.
3. **`packages/domain` não tem `dist/`**: `main`/`types` apontam pra `src/*.ts` — assim que o
   Metro (passenger/driver) e o `tsc` (tipos) sempre consumiram. Rodar isso cru em runtime com
   `node` puro (sem tsx/ts-node) quebra: ou depende do "type stripping" nativo do Node (versão-
   dependente) OU, se o pacote ganhar `"type":"module"` pra isso funcionar, o `tsc` do apps/api
   (NodeNext) passa a EXIGIR extensão explícita (`.js`) nos imports relativos internos do pacote
   (`TS2835`) — e `packages/domain/src` foi escrito no estilo "bundler" (sem extensão), porque é
   assim que Metro/Vite esperam. Tentei as duas pontas, as duas furam.
   **Solução adotada:** no estágio de build, compilar **só o entry point que o apps/api realmente
   usa** (a raiz — nenhum arquivo de apps/api importa `/passenger` nem `/driver`) para JS puro
   (CommonJS), com um `tsc` solto (não o `npm run build` do pacote):
   ```
   npx tsc packages/domain/src/index.ts --outDir /domain-dist --rootDir packages/domain/src \
     --module commonjs --moduleResolution node --target es2022 --esModuleInterop --skipLibCheck \
     --declaration false --strict --ignoreDeprecations 6.0
   ```
   (`--moduleResolution node` é o `node10` — hoje avisa "deprecated"; `--ignoreDeprecations 6.0`
   cala o aviso, que senão vira erro com `--strict`.) Escreve um `package.json` mínimo
   (`"main":"index.js"`) do lado, e no estágio runtime troca o link simbólico do workspace por
   esse JS: `RUN rm -rf node_modules/@vuumbora/domain && COPY --from=build /domain-dist
   ./node_modules/@vuumbora/domain`. O `dist/*.js` do apps/api (ESM, `"type":"module"`) importando
   esse pacote CommonJS funciona nativamente — interop ESM→CJS é estável desde o Node 12, não
   depende de versão nem de feature experimental. **Zero mudança em `packages/domain` em si** —
   zero risco pros outros consumidores (Metro, Vite, tsx).
4. O mesmo bug existia em `apps/api/Dockerfile.worker` (cópia espelhada de propósito do
   Dockerfile principal) — mesma correção, replicada.
5. Novo job de CI `docker-build`: roda `docker buildx build` de verdade (contexto = raiz, igual
   ao Easypanel) pros 4 Dockerfiles que usam o monorepo (api, api/Dockerfile.worker, admin, site —
   **não** `scripts/backup/Dockerfile`, que não depende de npm workspaces). Com cache
   `type=gha` pra não pagar o custo toda vez. Isso é o que faltava: só um `docker build` real pega
   essa classe de erro antes do deploy.
6. **"A imagem monta" ≠ "a imagem sobe"** (pedido do dono antes de liberar um deploy com 15
   migrações: o medo é "sobe, migra, e SÓ ENTÃO morre no módulo" — banco migrado, API fora do ar).
   Acrescentei ao job `docker-build` um passo que roda a imagem de verdade (`docker run --rm`,
   `--load` no build anterior pra imagem existir localmente) com `DATABASE_URL` apontando pro TLD
   reservado `.invalid` (RFC 2606 — nunca resolve, sem flakiness de rede real) e os 3 segredos
   obrigatórios (`AUTH_PEPPER`, `AUTH_JWT_SECRET`, `ADMIN_TOTP_ENCRYPTION_KEY` — ver
   `apps/api/src/lib/boot-secrets.ts`) **gerados no próprio passo** com `openssl rand`, como env de
   **runtime** do `docker run` — nunca `--build-arg` (gravaria no histórico da imagem). Critério:
   NÃO pode aparecer `ERR_MODULE_NOT_FOUND`/`Cannot find module` no log; TEM que aparecer
   `[migrate] esperando o banco responder` (prova que passou da resolução de módulos e chegou à
   tentativa real de conexão). Não confere o código de saída — morrer com `exit 1` porque o banco
   (que não existe de propósito) nunca respondeu é o resultado CORRETO esperado.
   **Confirmado com o Node local** (sem Docker): rodei `node dist/server.js` com esses mesmos env
   vars contra o `node_modules/@vuumbora/domain` CRU (link do workspace, sem o swap) e reproduzi o
   `ERR_MODULE_NOT_FOUND` de verdade; rodei de novo contra a pasta `runtime` montada à mão (com o
   swap aplicado) e o boot passou limpo até `[migrate] esperando o banco responder (até 2s)...` +
   `getaddrinfo ENOTFOUND docker-build-sem-banco.invalid`. Os dois greps do passo classificam os
   dois casos certo (testado com as duas saídas reais). Note: `DB_BOOT_WAIT_SECONDS=2` e
   `CREATE_DATABASE_IF_MISSING=false` deixam isso rápido (2-3s), sem precisar matar o contêiner.

## Sem Docker nesta máquina (confirmado de novo em 03/12/2026, não é so "nao tentei")

Nem Docker Desktop (não instalado), nem Docker dentro do WSL (`Ubuntu` existe mas não tem
`docker`; teria que instalar via `sudo apt`, e o `sudo` pede senha interativa que eu não tenho —
**não tente contornar isso**, é exatamente o tipo de limite que se respeita). O `docker build`
real só acontece hoje nos runners do GitHub Actions (job `docker-build` acima).

**Prova possível sem Docker, quando aparecer de novo:** montar à mão, numa pasta fora do repo
(scratchpad), uma réplica EXATA de cada `COPY`/`RUN` do Dockerfile — `npm ci` só com os arquivos
que o Dockerfile copia (pega erro real de sincronia lockfile/package.json e de resolução de
workspace), depois o `RUN` de build de verdade (pega `TS2307`/`TS2835` de verdade). Pra validar
RUNTIME (import em produção, sem TypeScript), montar a pasta final à mão também (`node_modules` +
o que o `COPY --from=` final levaria) e importar os arquivos compilados reais com `node` puro —
isso pegou o problema do item 3 acima (puramente por análise de código eu teria escolhido
`"type":"module"` e quebraria no `tsc`).

**Armadilha de ambiente (Windows, não é do Docker):** rodar `npm ci`/`npm install` direto na raiz
do repo AO VIVO (não numa cópia) é arriscado aqui — travou uma vez com `EPERM` num binário nativo
trancado (`lightningcss`, provavelmente em uso por um dev server rodando), e no caminho **reverteu
sem aviso** uma edição recém-feita em `package.json`/`package-lock.json` de volta ao estado do
HEAD (confirmado por `git diff` + `mtime` do arquivo coincidindo com a hora do `npm ci`). Lição:
qualquer edição de `package.json`/lockfile se valida numa CÓPIA isolada (scratchpad), nunca
rodando `npm ci` contra a raiz do repo de verdade enquanto há editor/dev server por perto.

---

Infra de backup (preparada, ver `scripts/backup/*`, `docs/backup-e-restauracao.md`):
- **Migração nova pode quebrar o drill de restauração**: a 0012 faz REVOKE em `schema_migrations`,
  tabela que o runner da API cria. Aplicar `*.sql` cru num banco limpo falha. O drill cria
  `schema_migrations` e registra cada arquivo (imita `apps/api/src/migrate.ts`). Se o runner mudar,
  ajustar o drill. Causa raiz: duas implementações do mesmo passo (runner x drill).
- CI usa `postgres:18`; cliente `pg_dump` precisa ser >= servidor (imagem de backup é
  `postgres:18-alpine`). Versão do Postgres de produção no Easypanel não confirmada.
- Ferramentas locais: Postgres 18 em `C:\Program Files\PostgreSQL\18\bin` (initdb/pg_ctl, cluster
  temporário em porta própria); actionlint e shellcheck via `pip install actionlint-py
  shellcheck-py` num venv.
- Tool Bash nesta máquina quebra heredoc com apóstrofo em linha de texto: usar Write para criar
  scripts.

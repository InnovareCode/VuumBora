---
name: project-ci-healthz-domain-esm-dockerfile-trick
description: Por que o passo "Subir a API e conferir /healthz" do CI quebrava (ERR_MODULE_NOT_FOUND em @vuumbora/domain) desde 02/12/2026, por que é só do CI (produção já estava protegida pelo Dockerfile) e a correção aplicada em .github/workflows/ci.yml. Ler antes de tocar nesse passo ou no Dockerfile do apps/api.
metadata:
  type: project
---

Investigado em 03/12/2026 a pedido do Atlas (bloqueava deploy com 15 migrações represadas). Falha era
100% determinística, não flaky.

## Causa raiz

`packages/domain/package.json` não tem `"type": "module"` e não tem `dist/` — `main`/`exports` apontam
direto para `src/index.ts` (cru). Isso é intencional: Metro (apps/passenger, apps/driver) e `tsx`
(testes, `npm run dev`) resolvem esse `.ts` cru sem problema.

O passo do CI roda `npm run build --workspace @vuumbora/api` (compila só apps/api para `dist/server.js`,
JS puro) e depois `node dist/server.js` **sem** `tsx`/`ts-node` — o loader NATIVO do Node. Nesse loader,
Node vê `packages/domain/src/index.ts` sem `"type"` no `package.json` (default CommonJS), mas DETECTA
sintaxe `export`/`import` dentro do arquivo e **reclassifica como ESM** (`MODULE_TYPELESS_PACKAGE_JSON`
warning + "Reparsing as ES module" — esse auto-detect está ligado por padrão desde Node ~20.19/22.7, então
vale tanto pro Node 22 do CI quanto pra qualquer Node recente local). Uma vez em modo ESM, o resolvedor do
Node exige extensão explícita em specifier relativo — `./trip-lifecycle` (sem `.js`) em
`packages/domain/src/index.ts` → `ERR_MODULE_NOT_FOUND`, processo sai com código 1 antes de abrir a porta,
`/healthz` nunca responde, o passo esgota os 30s e falha.

`npm run check` (typecheck) não pega isso porque `tsconfig.base.json` usa `moduleResolution: "Bundler"`
(não exige extensão em import relativo) — é um comportamento SÓ do loader de runtime do Node, não do
compilador.

## Isto é só do CI, ou derruba produção também?

**Só do CI.** `apps/api/Dockerfile` já tem exatamente este problema resolvido desde 27/11/2026 (comentário
grande no topo do próprio arquivo, que eu só li depois de reproduzir o erro — merece leitura antes de
tocar em qualquer coisa de boot do `apps/api`): o estágio de build compila SÓ a raiz de
`@vuumbora/domain` para CommonJS (`npx tsc packages/domain/src/index.ts --module commonjs
--moduleResolution node ...`) e troca `node_modules/@vuumbora/domain` por esse JS compilado antes do
estágio de runtime. A imagem final nunca executa o `.ts` cru — o deploy real (Easypanel, via essa
imagem) não passa por este caminho quebrado. Confirmado batendo o `/healthz` local depois de fazer esse
mesmo swap: `{"status":"ok",...}`.

## A armadilha ao reusar o comando do Dockerfile fora do Docker: TS5112

O comando de compilar `packages/domain/src/index.ts` sozinho (arquivo na linha de comando, sem `-p`)
funciona dentro do Dockerfile porque o estágio de build só copia `tsconfig.base.json` — não existe
`tsconfig.json` no `cwd` (`/repo`). Fora do Docker (checkout completo do CI, ou máquina local), existe
`tsconfig.json` na raiz do repo, e o TypeScript 6.0.3 recusa compilar arquivo-a-arquivo com um
`tsconfig.json` por perto: `error TS5112: tsconfig.json is present but will not be loaded if files are
specified on commandline. Use '--ignoreConfig' to skip this error.` — precisa do `--ignoreConfig`
(o próprio erro já diz a flag).

## Correção

`.github/workflows/ci.yml`, job `api`: passo novo "Compilar @vuumbora/domain para CommonJS antes do
boot" entre as migrações e o `/healthz` — mesma receita do Dockerfile (+ `--ignoreConfig`), troca
`node_modules/@vuumbora/domain` (link do workspace) pelo JS compilado só para o boot. Depois de "Parar a
API", passo "Restaurar o link do workspace de @vuumbora/domain" (`if: always()`) devolve o link antes do
passo seguinte ("Testes do apps/api"), que precisa continuar vendo o `.ts` fonte (via `tsx`) — sem isso
um teste editando `packages/domain` depois deste ponto não apareceria nos testes do mesmo job.

## Como reproduzir localmente sem depender do log do CI (repo ficou público)

Repo público → `https://api.github.com/repos/.../check-runs/<job_id>/annotations` dá a annotation
("API nao ficou saudavel em 30s"), mas NÃO o `cat api.log` (isso é log comum, exige
`gh`/token — `GET .../jobs/{id}/logs` devolve 403 "Must have admin rights" sem auth mesmo em repo
público). Pra ver o erro real: cluster Postgres descartável (`initdb -A trust -U postgres -E UTF8
--locale=C`, ver [[feedback-testes-e-edicao-armadilhas-s1]]), `npm run build --workspace @vuumbora/api`,
`npm run migrate --workspace @vuumbora/api`, depois `npm run start --workspace @vuumbora/api` exatamente
como o passo do CI — o erro aparece na hora, sem precisar de token nenhum.

---
name: project-bcrypt-pool-a1
description: A-1 da rodada 3 (bcrypt derrubava a API) — pista de threads com bcryptjs, duas pistas (apps/admin), reserva por par antes do bcrypt, medidas antes/depois e armadilhas
metadata:
  type: project
---

Código: `apps/api/src/lib/bcrypt-pool.ts` (+ `bcrypt-worker.ts`). Testes: `test/bcrypt-pool.test.ts` (unitário, sem banco), `test/bcrypt-ceiling.test.ts` (custo 12 real, app+banco), `test/bcrypt-code-check.test.ts` (reserva do par).

- Decisão: threads (`worker_threads`) rodando o MESMO `bcryptjs` (sync dentro do worker), não `bcrypt` nativo nem argon2. Motivo: hash e algoritmo idênticos (nada a migrar), zero dependência nova (nativo exigiria mexer no package-lock da RAIZ e levar binário para a imagem Alpine com `npm ci --ignore-scripts`), e custo parecido (medido nesta máquina: bcryptjs 478 ms, nativo 406 ms por compare no custo 12). O ganho vem de sair da thread principal + limitar concorrência.
- Duas pistas: `app` (padrão min(2, CPUs-1), fila 8; env `AUTH_BCRYPT_CONCURRENCY`/`AUTH_BCRYPT_QUEUE_MAX`) e `admin` (fixa 1 vaga, fila 4). Excesso = `BcryptBusyError` -> 503 `server_busy` + `Retry-After: 3` (`unavailable()` em auth-http.ts e setErrorHandler em app.ts para o admin).
- `assertAppBcryptCapacity()`/`assertAdminBcryptCapacity()` no INÍCIO de login/register/verify/reset/admin: recusa antes de reservar tentativa (senão a recusa contaria como falha do titular). Sobra a corrida da rajada simultânea (aceita, documentada).
- verify-email e reset-password: `reserveCodeCheck` (escopo `code_request` com chave de prefixo `code_check:` — o CHECK do banco só aceita login/register/code_request, novo escopo exigiria migração), par = finalidade+tipo+alvo+IP, 10 por 15 min (`AUTH_CODE_CHECK_MAX_PER_PAIR`/`_WINDOW_MINUTES`), antes do bcrypt. `CodeCheckResult.blocked` agora carrega `retryAfterSeconds`.
- Medido (30 verify-email de IPs distintos, custo 12): ANTES 14 058 ms, /healthz p50 1 874 ms e máx 6 180 ms (4 sondas); DEPOIS 2 550 ms, 10 atendidas + 20 recusadas, /healthz p50 1 ms e máx ~50 ms (80+ sondas), admin 19 ms. Laço de eventos com 10 compares paralelos na principal: 1 010 ms parado; no nativo 18 ms; nas threads, <100 ms.
- Armadilha 1: `getDummyHash` guardava a promessa; uma recusa por pista cheia ficaria guardada para sempre (todo login 503). A falha agora limpa a variável; há teste (pista nasce cheia ANTES do app montar).
- Armadilha 2: o worker usa `.ts` sob tsx e `.js` no dist (escolha por `import.meta.url`); as threads herdam `--import tsx`. Provado nos dois caminhos (testes e `node dist/` sem tsx).
- Armadilha 3: aquecimento do hash descartável ao montar as rotas ocupa a pista; testes que contam operações precisam `await getDummyHash(custo)` antes.
- Limite conhecido: o teto vale por processo (cada réplica tem o seu) e sob ataque sustentado acima da capacidade o público também recebe 503 (o admin e o /healthz não). Borda (Traefik) e /48 do IPv6 seguem com a Vulcano.

## Rodada 3b (22/11/2026): M-1, B-1, B-3, B-4, B-5 (B-2 também)

- **B-1: NÃO dá para "desfazer a reserva"**: o papel `vuumbora_api` só tem INSERT em `login_attempts` (0017: "o contador só se acrescenta"), então DELETE falharia em produção e passaria nos testes (dono do banco). Correção: `reserve(origin)` toma o lugar na pista ANTES de gravar qualquer contador; o uso (`hash`/`compare`) nunca é recusado depois; sem uso, `release()` no `finally` (`withBcryptReservation`). Serviços: `login`/`verifyEmail` obtêm o hash descartável ANTES de reservar (cacheado = instantâneo; a frio, recusa antes de gravar). `assertAppBcryptCapacity`/`assertAdminBcryptCapacity` foram REMOVIDOS.
- **M-1**: cada chamada declara a `origin` (HMAC do balde /48 em `ctx.bcryptOrigin`; admin: `admin:<balde48>` em memória). Um balde segura no máximo 2 lugares de ESPERA (reservados + na fila); o que já roda não conta (sai da conta no `dispatch`). Contado só na espera de propósito (literal da Órion) e porque contar o que roda recusava o próprio titular que manda 2/s (11% de recusa medida). Env `AUTH_BCRYPT_MAX_PER_ORIGIN` (1..8, padrão 2). Limites por ROTA usam `routeRateLimitKey` (/48 IPv6); o GLOBAL (100/min) e os contadores do banco seguem no /64 de propósito (um /48 de provedor soma assinantes).
- Medido (bancada: pista 2x8, custo 12, atacante 6/s, titular 1 a cada 500 ms, 10 s, 24 CPUs): ANTES titular recusado 16%, 16%, 32% (espera p50 2,2 s; a Órion mediu 60% numa máquina mais lenta); DEPOIS 0% em 6 de 6 (single e /48 girando /64), espera p50 ~1,1 s. Controle: atacante girando /64 com a chave no /64 volta a 47-53% de recusa (é o /48 que protege).
- **B-4**: vigia por operação (`jobTimeoutMs` 20 s, conta da ENTREGA à thread, inclui a subida dela) mata a thread (`lose` + `terminate`, razão `Timeout`); `close(graceMs=10 s)` espera as operações só até o prazo (`PoolClosed`). Teste usa `test/helpers/flaky-worker.ts` (a senha `trava` entra em laço síncrono) e aquece as DUAS threads antes (senão a subida sob tsx estoura o prazo curto).
- **B-3**: `CurrentLegalCache` (src/lib/current-legal-cache.ts) SÓ no GET `/v1/legal/current`; cadastro/reaceite/portão leem o banco na hora (um cache aí daria 409 em loop até vencer). Só guarda `ok`, single-flight, prazo conta do início da consulta. `legal-consent-api.test.ts` roda com TTL 0 (troca o catálogo a cada teste).
- **B-5**: piso 10 do `AUTH_BCRYPT_COST` quando `NODE_ENV` não é `test`/`development` (ausente conta como produção, igual ao env.ts): identidade falha FECHADA (503) e o boot avisa `AUTH_BCRYPT_COST:below_production_floor`.
- **B-2**: `buildApp({ onRoute })` (só testes) enumera toda rota; `test/consent-gate-coverage.test.ts` tem a tabela `ROUTE_POLICY` (rota nova sem classificação FALHA) e controle negativo com rotas sintéticas.
- **Consequência de produto a lembrar**: o lugar é tomado antes do banco, então rajada de requisições do MESMO IP/balde passa a levar 503 `server_busy` a partir da 3ª simultânea (antes: 429 do par). Testes de concorrência do lock do par agora vão ao repositório (`reserveDelayedAttempt`, `reserveFailureSlot`), e pela HTTP só com 2 simultâneas.

### Passada 3 da Íris sobre a 3b (F1, F2, F4)

- **F1 (CI vermelho no teste do pool)**: a asserção `elapsed > 800` dependia da CPU (num runner 2x mais rápido, 6 compares em 2 threads levam ~0,7 s e falha sem defeito). Agora o teste MEDE uma comparação de custo 12 no pool (mínimo de 3, depois do aquecimento): `single > 50 ms`, `elapsed >= 2 x single`, e o laço usa p99 (não o máximo) com limite `min(200, max(60, single/2))`. Mutantes mortos: bcrypt na thread principal (p99 924 ms contra limite 200) e pool sem trabalho real (single 0 ms).
- **F2**: `AUTH_BCRYPT_QUEUE_MAX=64` em `test/helpers/auth-env.ts` (maior disparo da suíte é 16). A pista dos testes de teto (bcrypt-ceiling) fixa 2+4 depois do import.
- **F4**: já resolvido pela reserva antes do banco (503 não grava nada); ganhou teste de rajada simultânea (verify-email, reset, cadastro: linhas = só as atendidas).
- Teste pinado a 2 CPUs revelou 3 fragilidades PRÉ-EXISTENTES/NOVAS: (a) o warm-up com prazo curto de teste estoura pela subida da thread sob tsx (corrigido com `jobTimeoutMs` mutável: aquece com 60 s e só depois encurta); (b) rajada de 16 simultâneas esbarra na capacidade (corrigido pela fila 64); (c) `admin-hardening` "conta inexistente" assumia que o compare de custo 12 do hash descartável do admin termina em menos de 1 s (falha igual no HEAD sob 2 CPUs; o teste agora recoloca a falha no instante atual). Falha de um teste pode vazar requisições em voo para o teste SEGUINTE (ex.: retenção apagou/guardou contas a mais): olhe a PRIMEIRA falha.
- Pinar CPU no Windows: `Start-Process node ... -PassThru` + `$p.ProcessorAffinity = [IntPtr]3` (PowerShell, script em arquivo); `start /affinity` pendura o Git Bash. Filhos herdam; conferir com `availableParallelism()`.

## Q7 da passada 7 da Íris (22/11/2026): M8 (login do admin) sobrevivia — corrigido

Causa raiz: `admin-auth-service.ts` tinha um motivo LEGÍTIMO para importar `bcryptjs` (o `DUMMY_PASSWORD_HASH` do
boot), então `test/bcrypt-static-scope.test.ts` (que só varre QUAIS arquivos importam a biblioteca, não cada
chamada dentro deles) não enxergava um bypass do pool bem ali — um `bcrypt.compareSync` extra não acrescentava
import novo. A rede DINÂMICA (`bcrypt-ceiling.test.ts`) também não pegava: ela mede a pista PÚBLICA sob rajada
sustentada, e o login do admin não entra nessa janela.

Correção: o hash descartável saiu para `src/lib/admin-dummy-hash.ts` (só isso — `ADMIN_DUMMY_PASSWORD_HASH`,
`bcrypt.hashSync` no load do módulo). `admin-auth-service.ts` não importa `bcryptjs` NUNCA MAIS; a `ALLOWED` do
teste estático troca `services/admin-auth-service.ts` por `lib/admin-dummy-hash.ts`. Com isso, qualquer import
novo de `bcryptjs` no serviço de login do admin É o bypass, e a rede estática morre nele — provado numa cópia
descartável (só `src/` + o teste, sem banco: o teste é 100% estático) com `bcrypt.compareSync` direto no lugar de
`reservation.compare`: Q1 falha na hora. Revertido (repositório nunca mutado), suíte real 494/494.

Como evitar repetir: ao isolar um "hash descartável de boot" para zerar o escopo de uma rede estática por-arquivo,
sempre conferir se o módulo de origem mantinha ALGUM outro motivo de import legítimo — se mantiver, a rede continua
cega para aquele arquivo.

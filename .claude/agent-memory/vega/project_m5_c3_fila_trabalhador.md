---
name: project-m5-c3-fila-trabalhador
description: Fatia C3 do M5 (fila de trabalhos no Postgres + processo trabalhador, docs/plano-m5.md N11/N12) — desenho, decisoes, bug real de timer pendurado, e como provei "2 workers nunca pegam o mesmo job" com 2 processos reais
metadata:
  type: project
---

Feito em 01/12/2026. Caminho crítico do M5 (C1→**C3**→C4→C5→C8). Zona: `apps/api/src/jobs/**` e
`apps/api/src/worker.ts` (não toquei em migrations/Cronos nem apps/passenger/Lyra, que trabalhavam
em paralelo).

**Desenho (`jobs/queue.ts`, `jobs/event-bus.ts`, `jobs/runner.ts`, `jobs/registry.ts`):**
- A tabela `jobs` (migração 0027) só tem status `pending/done/failed` — **sem `running`**. A
  invariante "2 trabalhadores nunca pegam o mesmo trabalho" não vem de uma coluna de dono: vem de
  `claimAndRun` reivindicar E PROCESSAR dentro da MESMA transação (`SELECT ... FOR UPDATE SKIP
  LOCKED`, handler roda com a linha ainda travada, só então `UPDATE status + COMMIT`). Se o
  processo cai no meio, a transação nunca comita, o Postgres libera o lock sozinho, a linha
  continua `pending` — por isso "trabalho atrasado roda depois de reinício" sai de graça do mesmo
  mecanismo.
- `enqueueJob` sempre entra na transação de quem está mudando a corrida; usa
  `ON CONFLICT (kind, trip_id) WHERE status='pending' DO NOTHING` (mesmo predicado do índice único
  parcial da 0027) e publica `pg_notify` DENTRO da mesma transação — só sai no COMMIT (N12). Com
  `trip_id = NULL` (trabalho sem corrida), nunca colide — útil pra teste, nulo nunca é igual a nulo.
- `EventBus`/`createPostgresEventBus`: conexão dedicada (NUNCA do pool — `LISTEN` é por sessão) com
  reconexão automática. Expõe `ready: Promise<void>` (resolve após o primeiro `LISTEN` real) —
  criei isso **só para teste determinístico** (esperar "já tá escutando" em vez de `sleep`); em
  produção `subscribe()` já funciona antes disso (fila no `connect()`).
- `runWorker`: reivindica 1 por vez; ocioso → dorme até `NOTIFY` OU `pollIntervalMs` (relógio local é
  só o atalho de segurança pra `run_at` futuro — retentativa/`expire_offer` agendado não geram
  `NOTIFY` novo na hora certa). `stop()` seta `stopping=true`, acorda do sleep, espera a iteração EM
  ANDAMENTO (não cancela o handler), e é **idempotente** (cacheia a própria promise).

**Bug real que o próprio teste pegou (não hipotético): timer de desligamento pendurado.**
`stop()` criava `setTimeout(resolve, shutdownTimeoutMs)` pra competir com o laço (`Promise.race`),
mas nunca limpava esse timer quando o laço vencia a corrida primeiro (quase sempre) — o processo
ficava vivo até o timer dos 30s disparar sozinho. Sinal: a suíte de 3 testes do runner caiu de
~33s pra ~3s só de adicionar `clearTimeout` no `finally`. Mesmo bug, forma menor, no
`scheduleReconnect` do EventBus (reconexão agendada sem guardar o handle pra `close()` cancelar) e
no `stopWorker` do helper de teste (`setTimeout` de 8s de fallback sem `clearTimeout` no `exit`).
**Causa raiz genérica: todo `setTimeout` que corre uma `Promise.race` ou serve de "plano B" tem que
guardar o handle e limpar no caminho que NÃO foi por ele** — "funciona" (os testes passam) não
prova "não pendura o processo"; só apareceu porque medi a duração da suíte.

**Como provei "2 workers nunca pegam o mesmo job" — DOIS PROCESSOS reais, não dois objetos:**
`test/jobs-two-workers.test.ts` + `test/helpers/job-worker-process.ts` (`child_process.spawn`, dois
`node --import tsx`, cada um com seu próprio `pg.Pool`, falando com o MESMO Postgres). Protocolo por
stdout/stdin pra não precisar de IPC: filho avisa `READY` (depois de `handle.ready`, i.e. já com
`LISTEN` de pé) — o PAI só enfileira os 40 trabalhos DEPOIS dos dois `READY` (handshake
determinístico, contenção real desde o primeiro trabalho, não "um pega tudo antes do outro
nascer"); desligamento por `STOP\n` no stdin, não por sinal — ver a entrada sobre
`kill -TERM` no Windows em [[feedback-corrida-sem-sleep-e-ferramentas]]. Prova por MUTAÇÃO: tirei o
`FOR UPDATE SKIP LOCKED` de `claimAndRun` e o teste morreu nas 3 rodadas (duplicata detectada);
devolvi o código e o teste voltou a passar — não é verde "por acaso".

**Armadilha de teste que não é do código:** `claimAndRun` pega o pendente MAIS ANTIGO da tabela
INTEIRA (correto — a fila é única). Sem `beforeEach` limpando `jobs`, um trabalho deixado pendente
de propósito por um teste anterior ("não duplica") é a próxima coisa que outro teste reivindica, não
o seu próprio job — 3 testes falharam assim até eu adicionar `DELETE FROM jobs` no `beforeEach` de
`jobs-queue.test.ts`.

**Handlers de `dispatch`/`expire_offer`/`search_timeout` continuam NÃO implementados** (são do C4
`trips/**` e C5 `dispatch/**`) — `registry` nasce vazio em `worker.ts`, com comentário de onde C4/C5
registram. Hoje nada enfileira esses trabalhos; um `kind` sem handler é tratado como falha normal
(reentrega e, no fim das tentativas, `failed`) — não derruba o processo, não trava a fila.

**Achado fora da minha zona, repassado (não corrigi):** suíte completa (`npm test`, 783 testes, 3
falhas) — as 3 são ANTERIORES ao C3: `driver-presence-db.test.ts` passa 100% isolado (poluição de
OUTRO teste; o arquivo roda alfabeticamente ANTES dos meus `jobs-*.test.ts`, então não fui eu);
`favorite-rating-safety-db.test.ts` tem bug real (`trips_fare_quote_id_fkey` impede
`fare_quotes_purge_deleted_account()` de apagar uma cotação ainda referenciada por `trips` — FK da
0027 sem `ON DELETE` interagindo com o gatilho da 0029) — zona do Cronos (C1/C2), reportar pro
Atlas/Cronos.

Ver [[feedback-corrida-sem-sleep-e-ferramentas]] (acréscimo 01/12) para as armadilhas de ferramenta.

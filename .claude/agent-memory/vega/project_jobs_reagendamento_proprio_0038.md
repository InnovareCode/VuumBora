---
name: project-jobs-reagendamento-proprio-0038
description: Bug real achado pelo arnês de carga da Íris (02/12/2026) — dispatch perdia o próprio reagendamento em silêncio; causa raiz no índice único da fila (0027) e a correção (0038, locked_at IS NULL)
metadata:
  type: project
---

**Sintoma medido pela Íris:** em ~19 de 200 corridas simuladas sob carga, a corrida nunca recebia `dispatch`
de novo e morria `failed` 180 s depois, **com motorista livre**. Não era hipotético — veio de um arnês de
carga real, e eu confirmei lendo `apps/api/src/dispatch/dispatch-job.ts` e `apps/api/src/jobs/queue.ts`.

**Causa raiz:** `dispatch-job.ts` reagenda o PRÓPRIO trabalho (`enqueueJob`/`enqueueOrRescheduleJob`, kind
`dispatch`, mesmo `trip_id`) em três pontos, de DENTRO da transação que `claimAndRun` já abriu para
reivindicar ESSE MESMO trabalho (`expire-job.ts` faz o mesmo ao reagendar `dispatch` depois de expirar uma
oferta). `claimAndRun` só marca `status = 'done'` DEPOIS do handler retornar — durante a execução a linha
continua `status = 'pending'`, só com `locked_at` preenchido. O índice único parcial da 0027
(`jobs_one_pending_per_trip_kind`, `UNIQUE (kind, trip_id) WHERE status = 'pending'`) não distinguia
"pendente esperando" de "pendente em execução": o `ON CONFLICT ... DO NOTHING` do reagendamento colidia com
O PRÓPRIO trabalho em andamento e descartava o reagendamento SEM erro — o handler nunca conferia o `id`
nulo que voltava.

**Armadilha que eu mesmo quase caí (e a Íris avisou de propósito no pedido):** trocar `enqueueJob` por
`enqueueOrRescheduleJob` (DO UPDATE) NÃO resolve — o conflito seria com a MESMA linha (mesmo `id`, DO
UPDATE atualiza, nunca insere outra), e `claimAndRun` marca `done` exatamente essa linha pelo `id`
CAPTURADO antes do handler rodar, apagando o reagendamento do mesmo jeito. Provei isso com mutação (rodei o
teste novo contra o código revertido): os dois caminhos (DO NOTHING e DO UPDATE) falham igual quando o
conflito é contra a própria linha travada.

**Correção real (migração 0038):** o índice passa a exigir `locked_at IS NULL` além de `status = 'pending'`
— renomeado para `jobs_one_free_pending_per_trip_kind` (o nome velho, "pendente" sem distinguir livre de
em-execução, era exatamente a premissa errada). Com isso, a linha EM EXECUÇÃO (locked_at preenchido pela
própria `claimAndRun`, logo após a reivindicação) sai do universo do índice: um reagendamento do MESMO
tipo/corrida nessa janela cria uma LINHA NOVA (livre), que convive com a original até ela virar `done`.
`enqueueJob`/`enqueueOrRescheduleJob` (`src/jobs/queue.ts`) tiveram o `ON CONFLICT` atualizado com o MESMO
predicado — sem isso o Postgres recusa o INSERT com 42P10 (nenhum índice único casa a especificação).

**Regra geral para qualquer fila com "no máximo um pendente por chave" + handler que reagenda a si mesmo:**
se o status não muda enquanto o handler roda (nenhum estado "running" — só `locked_at`/lock de linha), o
índice de unicidade de "pendente" tem de excluir explicitamente a linha travada, ou todo
self-reschedule-enquanto-roda vira descarte silencioso. Pensar nisso ANTES de escrever o handler que
reagenda, não depois que a carga encontrar.

**Como provei o teste pega o bug de verdade (não é verde por acaso):** reverti o `ON CONFLICT` de
`src/jobs/queue.ts` para o predicado antigo (sem `locked_at IS NULL`) contra um banco migrado só até 0037
(tirei a 0038 da pasta `migrations/` temporariamente) — os dois testes novos (`enqueueJob` e
`enqueueOrRescheduleJob` reagendando a própria linha) falharam exatamente como o sintoma relatado (1 linha
sobra, não 2). Devolvi tudo e a suíte ficou verde de novo. **O teste de regressão mede o estado DEPOIS de
`claimAndRun` retornar** — é o ponto exato onde uma correção ingênua passaria verde.

**Zona tocada:** `apps/api/migrations/0038_jobs_allow_reschedule_while_running.sql`,
`docs/sql/rollback/0038_down.sql`, `src/jobs/queue.ts` (ON CONFLICT + comentários),
`src/dispatch/expire-job.ts` (só comentário, cita o nome do índice), `test/jobs-queue.test.ts` (2 testes
novos no describe "reagendamento do PRÓPRIO trabalho enquanto ele ainda está rodando").

Ver [[project-m5-c3-fila-trabalhador]] (desenho original de `enqueueJob`/`claimAndRun`) e
[[project-m5-c5-despacho]] (`enqueueOrRescheduleJob`, criado para `expire_offer`).

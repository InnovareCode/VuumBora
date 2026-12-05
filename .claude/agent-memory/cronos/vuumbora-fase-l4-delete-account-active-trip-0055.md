---
name: vuumbora-fase-l4-delete-account-active-trip-0055
description: Migração 0055 (fase L4 da fila LGPD) — delete_account() passa a recusar com corrida não terminal (passageiro OU motorista); fare_quotes_passenger_account (0026) já tornava "deletada + corrida em voo" inatingível por SQL
metadata:
  type: project
---

0055_delete_account_blocks_active_trip.sql (05/12/2026). Rollback em docs/sql/rollback/0055_down.sql.
Próximo número livre: 0056.

**O pedido (docs/arquitetura-antifraude-e-fila-lgpd.md §B6/§B9, LG1-LG3, fase L4):** `delete_account()`
ganha UMA verificação: `RETURN 'active_trip'` se o titular tem corrida NÃO TERMINAL, sem alterar nada. As
duas portas (app `POST /v1/auth/delete-account` e painel `fulfil/deletion`) chamam a MESMA função — não há
lugar para reimplementar o critério duas vezes.

**Terminal é o conjunto de I3/I4** ([[vuumbora-nucleo-corrida]], 0027): `'completed', 'cancelled', 'failed'`.
Qualquer outro status é "em voo".

**Decisão não óbvia: o check olha `passenger_id` OU `driver_id`.** `delete_account()` é a MESMA função para
conta de passageiro e de motorista (0024 já estendeu o corpo pro motorista) — uma conta de motorista com
corrida em `driver_assigned`..`in_progress` também precisa travar, mesmo sem nunca ter sido "titular" como
passageiro daquela corrida. Testado (`delete-account-active-trip.test.ts`): motorista em `driver_assigned`
→ `active_trip`, conta e `drivers` intactos.

**Onde entra no corpo:** depois do `FOR UPDATE` (a trava de concorrência já pegou a linha) e ANTES de
qualquer `UPDATE` — DEPOIS dos early-returns de `not_found`/`already_deleted` (se a conta já está
`'deleted'`, nem olha `trips`; a ordem importa porque simular "já deletada + corrida em voo" por SQL dá
`already_deleted`, não `active_trip` — mas ver achado abaixo sobre essa simulação ser irreal).

**Achado que vale registrar (defesa em profundidade, não planejada assim): "conta deletada com corrida em
voo" é um estado INATINGÍVEL no banco, mesmo por SQL direto.** `fare_quotes_passenger_account` (0026,
[[vuumbora-geografia-e-preco]]) já recusa cotação pra conta não-ativa, e toda corrida nasce de uma cotação
(`trips.fare_quote_id NOT NULL UNIQUE`). Como `delete_account()` só chega a `status='deleted'` depois de
passar por este check novo, não existe caminho (nem simulado) para uma conta `'deleted'` ganhar uma corrida
não terminal depois. Tentei simular isso no teste de idempotência e o próprio `INSERT INTO trips` falhou com
23514 `fare_quotes_passenger_account` — o teste ficou provando a INATINGIBILIDADE em vez do cenário original
pedido. Fiz constar isso no handoff para o Atlas, em vez de forçar um teste que "passa" sem provar nada.

**Base copiada:** a vigente (0048, `accounts_block_complete`/0049 não reescreve a função) — nunca 0022/0025
(lição já registrada na própria 0048 e repetida em [[vuumbora-fix-0030-purge-trip-fk]]: copiar versão velha
quebra `migration-runner.test.ts`, que compara `md5(prosrc)` byte a byte).

**Prova:**
- `md5(prosrc)` do rollback == `md5(prosrc)` de um banco migrado só até 0048 (`4e429a9c4632da873218784c8e2a2a07`), conferido manualmente via psql antes de escrever os testes automatizados.
- `migration-runner.test.ts` inteiro (6/6) — os cenários "0024/0025/0026 EM DIANTE" sobem e DESCEM pelos rollbacks de TODOS os arquivos do diretório (lista dinâmica via `readdirSync`), então já exercitam 0055 dentro da cadeia inteira sem precisar editar o arquivo de teste.
- `delete-account-active-trip.test.ts` (novo, 7/7): recusa em 3 fases diferentes (`requested`, `in_progress`, motorista em `driver_assigned`) com conta 100% intacta (`deepEqual` antes/depois); corrida terminal não bloqueia (isolada e em histórico com 2 corridas fechadas antes); já-deletada continua idempotente.
- **Por mutação:** reapliquei a função SEM o check (corpo exato da 0048) num banco descartável — as 3 reprovações de `active_trip` falharam (`actual: 'ok'`), confirmando que o teste de fato depende da trava nova, não de outra coisa.
- Suíte adjacente rodada (não a suíte inteira): `identity-account-delete.test.ts`, `trip-core-db.test.ts`, `runtime-role.test.ts` — 52/52, sem regressão de privilégio (vuumbora_api só precisa de `SELECT` em `trips`, que já tinha).

**Pendência para quem pegar a próxima fatia (Vega, A ordem é Cronos → Vega → Lyra nesta fase):**
`DeleteAccountOutcome` (`src/repositories/identity-repository.ts`) ainda é só
`'ok' | 'already_deleted' | 'not_found'` — não inclui `'active_trip'`. Não toquei TS nenhum (fora de escopo
do Cronos). A rota `POST /v1/auth/delete-account` (`auth-route.ts`) e a futura `fulfil/deletion` do painel
precisam mapear esse retorno pra 409 `active_trip` (contrato já documentado em
docs/arquitetura-antifraude-e-fila-lgpd.md §B7/§B8).

**NÃO tocado aqui (outra fatia, mesma função):** escrubagem de `risk_cases.resolution_note` (fase A1 do
antifraude) — o plano do projeto já avisa que as duas tocam `delete_account()` e não podem rodar em
paralelo. Quem fizer A1 depois copia a versão da 0055 (com o check de `active_trip`), não a 0048.

Ver [[vuumbora-nucleo-corrida]] (I3/I4, grafo de transições), [[vuumbora-geografia-e-preco]]
(`fare_quotes_passenger_account`), [[vuumbora-m5-5-anonimizacao-trips]] e
[[vuumbora-fix-0037-fare-quote-address]] (outros pontos onde `delete_account`/exclusão cruza com `trips`/`fare_quotes`).

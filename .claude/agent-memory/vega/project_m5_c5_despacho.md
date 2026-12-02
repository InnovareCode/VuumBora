---
name: project-m5-c5-despacho
description: M5 fatia C5 (despacho completo, 01/12/2026) — dois bugs reais achados testando contra Postgres real (driver_preferences LEFT JOIN, trigger de missed_offers), migração 0033, armadilhas de teste geográfico/imutabilidade
metadata:
  type: project
---

Zona: `apps/api/src/dispatch/` (types, repository, matrix, dispatch-job, expire-job, search-timeout-job,
offer-service, offer-route, availability-service, location-route) + `apps/api/test/dispatch-flow.test.ts`.
Dono do `app.ts`/`worker.ts` nesta rodada (combinado com o Atlas; C6/tempo real não tocou nenhum dos dois).
Entregue: disponibilidade persistida, posição (`POST /v1/driver/locations`), candidatos (§3.2 passo 1),
Matrix com teto de 800ms + alternativa haversine (§3.2 passo 2), ofertas (accept/decline/current), expiração,
`search_timeout`, favorito (§3.3, só a lógica do despacho — CRUD é C11), elegibilidade por categoria (§3.4),
N20, N21.

**Bug real 1 — `driver_preferences` com `JOIN` comum exclui TODO motorista sem a linha.** A linha nasce sob
demanda (GET/PUT, fatia C11, ainda não construída); nenhum motorista de teste a tinha. `findFavoriteCandidate`
usava `JOIN driver_preferences pr` — qualquer motorista sem a linha desaparecia da janela do favorito
inteira, silenciosamente (nunca erro, só resultado vazio). Só apareceu testando contra Postgres real com um
motorista de verdade (sem preferências explícitas). Correção: `LEFT JOIN` + `COALESCE(pr.accepts_favorite,
TRUE)` — o padrão seguro do próprio contrato (`DriverPreferences`, `acceptsFavorite` nasce `TRUE`) vale
também na AUSÊNCIA da linha, não só quando ela existe. **Regra geral: toda consulta que depende de uma
tabela "nasce sob demanda" (preferências, configuração opcional) precisa de `LEFT JOIN` + `COALESCE` com o
padrão do contrato — nunca `JOIN` comum, mesmo que a tabela "devesse" ter uma linha para todo mundo.**

**Bug real 2 — `driver_online_state_guard` (0028) zera `consecutive_missed_offers` em QUALQUER `UPDATE` com
`online` já true.** O gatilho `BEFORE INSERT OR UPDATE` olha só `IF NEW.online THEN ... NEW.consecutive_missed_offers
:= 0`, sem checar se é de fato uma TRANSIÇÃO (estava offline, virou true) ou um `UPDATE` que nem toca a
coluna `online` (ex.: `incrementMissedOffersAndMaybeForceOffline` só soma 1 em `consecutive_missed_offers`).
O Postgres dispara o gatilho `BEFORE UPDATE` em QUALQUER `UPDATE` da linha (não só nas colunas do `SET`,
mesmo raciocínio do `trips_notify_event` da 0032: `UPDATE OF status` dispara sempre que `status` está no
`SET`, não só quando o valor muda) — e como `online` não estava no `SET` do meu `UPDATE`, `NEW.online`
herdou `OLD.online = true`, entrou no `IF`, e sobrescreveu o incremento de volta para 0. **N20 nunca
chegava a 2** — só apareceu rodando o cenário completo (duas ofertas expiradas em sequência, MESMO
motorista, nunca tocando `online` entre elas) contra o banco real; um teste que só checasse "o UPDATE não
lança erro" nunca pegaria isso. Correção: **migração 0033** (`CREATE OR REPLACE FUNCTION
driver_online_state_guard`), troca `IF NEW.online THEN` por `IF NEW.online AND (TG_OP = 'INSERT' OR NOT
OLD.online) THEN` — só reseta na TRANSIÇÃO para online, nunca num `UPDATE` que já estava online antes e
depois. Rollback em `docs/sql/rollback/0033_down.sql` (reabre o bug de propósito, documentado). **Regra
geral: todo gatilho `BEFORE INSERT OR UPDATE` que reage a "o valor X é verdadeiro" precisa decidir se quer
reagir a TODO estado-verdadeiro ou só à TRANSIÇÃO para verdadeiro — e isso só aparece testando um `UPDATE`
de OUTRA coluna na mesma linha, não só o caminho "feliz" que o gatilho foi escrito para proteger.**

**Armadilha de teste 1 — `fare_quotes`/`trips` exigem o ponto DENTRO da área de serviço real (`fare_quotes_inside_service_area`,
23514).** Tentei isolar cada teste com uma zona geográfica DIFERENTE (±1 grau) para o motorista não vazar
entre testes — quebrou todo teste que cria `fare_quotes`/`trips` (só `driver_presence` é livre de polígono).
**Correção: origem/destino do PEDIDO ficam SEMPRE nas coordenadas reais de Natal (fixas); o isolamento entre
testes é dos MOTORISTAS** (`afterEach` desliga, por SQL direto, todo `driverId` que o teste colocou online —
`driver_online_state`/`driver_presence` não têm restrição de área, só `fare_quotes`/`trips` têm).

**Armadilha de teste 2 — `trip_offers.expires_at` é IMUTÁVEL** (gatilho `trip_offers_guard`, "prazo... são
imutáveis", 42501). Não dá para fingir "o prazo já passou" com `UPDATE trip_offers SET expires_at = ...`.
Como o HANDLER (`handleExpireOfferJob`) nunca confere `expires_at` de novo (confia que foi chamado porque o
`run_at` do trabalho já chegou — a mesma garantia que o worker dá), basta chamar o handler DIRETAMENTE; o
relógio controlado está em NÃO esperar o tempo passar, não em reescrever uma coluna protegida.

**Armadilha de teste 3 — `enqueueJob` só ENFILEIRA; nada processa sem um trabalhador.** `declineOffer`/
`handleExpireOfferJob` enfileiram o próximo `dispatch`, mas ele só roda se algo chamar `claimAndRun`. Um
teste que verifica o efeito da recusa/expiração precisa de um `drainJobs()` (loop de `claimAndRun` com um
`JobRegistry` igual ao de `worker.ts`) — e precisa limpar `jobs` entre testes (`DELETE FROM jobs` no
`afterEach`), porque `claimAndRun` pega o pendente MAIS ANTIGO da TABELA INTEIRA (mesma armadilha já
registrada em [[project-m5-c3-fila-trabalhador]]).

**Reaproveitado da C4 (bug 1, SAVEPOINT):** `insertOffer` (I1/I2) e `insertTripLocationPoints` (janela do
`at`) usam `SAVEPOINT`/`ROLLBACK TO SAVEPOINT` em volta do comando que pode dar erro ESPERADO, exatamente
pelo mesmo motivo: sem isso, o erro esperado deixa a transação ABORTADA para o próximo comando.

**`enqueueOrRescheduleJob` (novo, `jobs/queue.ts`):** `expire_offer` tem exatamente UM trabalho pendente por
corrida (índice `jobs_one_pending_per_trip_kind`) — mas cada oferta NOVA precisa do PRÓPRIO prazo. O
`enqueueJob` comum (`ON CONFLICT DO NOTHING`) deixaria a 2ª oferta sem `expire_offer` (o trabalho da 1ª,
ainda "pendente" até o worker processar, bloquearia o `INSERT`). `enqueueOrRescheduleJob` faz `ON CONFLICT
DO UPDATE` (payload/run_at/attempts/last_error), republica `NOTIFY`.

**Simplificação CONSCIENTE:** não implementei o cache de 20s da fila ordenada (§3.2 passo 2) — cada
`dispatch` recalcula candidatos+Matrix do zero. Mais uma chamada à Matrix por oferta recusada/expirada
(dentro do orçamento/minuto), em troca de um trabalho sempre autossuficiente (sem depender de payload
sobrevivendo entre trabalhos). Puro ganho de performance pra depois, não muda comportamento.

**Lacuna conhecida (Cronos/Atlas, NÃO resolvida):** `conforto` (base_tier) é elegível automaticamente
(igual a `vuumbora`) porque não existe NENHUMA coluna/tabela para marcar um veículo Conforto, e o gatilho de
`driver_category_eligibility` (0028) só aceita categoria `modifier` ali — "Conforto só com marcação manual
do admin" (§13 item 6, decidido) não tem onde morar no schema hoje.

**Lacuna conhecida (trips/, fora do meu alcance nesta rodada):** `passenger-service.ts`/`driver-service.ts`
não revogam a oferta PENDENTE quando a corrida sai de `searching_driver` por cancelamento — meus handlers
(`expire-job.ts`, `search-timeout-job.ts`) se defendem relendo `trip.status` antes de agir (revoked em vez
de expired quando a corrida já não está buscando), mas o aceite (`offer-service.ts#acceptOffer`) pode
deixar uma oferta "accepted" presa a uma corrida já cancelada (dado órfão documentado no código, nunca
atribuição errada — a ORDEM das duas `UPDATE` condicionais, oferta primeiro, trip depois, segue literalmente
o texto do plano/I5).

**Receita de banco de teste (reconfirmada):** Postgres 18 dedicado, porta nova (usei 5498), `CREATE ROLE
vuumbora_api LOGIN PASSWORD 'x'; GRANT USAGE ON SCHEMA public TO vuumbora_api;` ANTES de migrar (NUNCA
`GRANT ALL`) — ver [[project-m5-c4-nucleo-corrida-servidor]]. App conecta como o papel restrito via
`test/helpers/runtime-role-env.js` (`-c role=vuumbora_api` na connection string, funciona porque o usuário
de teste é superusuário).

Ver [[project-m5-c3-fila-trabalhador]] (jobs/queue.ts, mesma armadilha de `claimAndRun`/tabela inteira) e
[[project-m5-c4-nucleo-corrida-servidor]] (SAVEPOINT, receita de banco, `applyTripTransition` reusado).

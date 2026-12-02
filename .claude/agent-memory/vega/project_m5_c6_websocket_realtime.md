---
name: project-m5-c6-websocket-realtime
description: M5 fatia C6 (02/12/2026) — GET /v1/realtime de verdade; NOTIFY nasce de gatilho (0032), não de app.ts; visibilidade R1 fecha o "motorista devolveu e para de receber"; como testar WS real contra Postgres real
metadata:
  type: project
---

Zona: `apps/api/src/realtime/` (types, connection, connection-registry, rate-limiter, frame-parsing,
visibility, auth, location-query, route, index) + `apps/api/migrations/0032_notify_realtime_events.sql`
+ testes (`test/realtime-route.test.ts`, `test/event-bus-reconnect.test.ts`). **Nunca toquei em
`app.ts`/`trips/**`/`dispatch/**`** — zona do Vega A (C4/C5) nesta rodada.

## Decisão central: o `NOTIFY` nasce de GATILHO no banco, não de `publishEvent` chamado pela aplicação

O plano (`docs/plano-m5.md` §2.1) diz "grava `trip_events`... e emite `NOTIFY trip_event`" como se fosse
parte de `applyTripTransition` — mas em 02/12/2026 isso **não existia em código nenhum** (conferido:
nenhum `publishEvent`/`pg_notify` em `trips/repository.ts`). Em vez de pedir para tocar `trips/**`
(fora da minha zona) para adicionar a chamada, a migração 0032 cria TRÊS gatilhos `AFTER INSERT/UPDATE`:

- `trips_notify_event` (AFTER INSERT OR UPDATE OF status ON trips) → `pg_notify('trip_event', <trip id>)`.
- `trip_location_points_notify` (AFTER INSERT) → `pg_notify('trip_location', <trip id>)`.
- `refresh_token_families_notify_revoked` (AFTER UPDATE OF revoked_at, só NULL→NOT NULL) → `pg_notify('account_revoked', <account id>)`.

Payload é SÓ o id (nunca o estado): o ouvinte sempre relê a tabela para o valor FINAL no momento em que
processa — nunca confia no payload como fonte da verdade (o `NOTIFY` pode chegar atrasado, fora de
ordem entre canais, ou duas vezes sob reconexão do listener). Vantagem desta forma: funciona para
QUALQUER caminho de escrita (C4 hoje, C5 quando existir, admin, o que vier), sem precisar lembrar de
chamar `publishEvent` em cada um. `pg_notify` não exige privilégio nenhum (`EXECUTE` é `PUBLIC` por
padrão) — zero `GRANT` novo em [[project-scripts-papel-restrito-vuumbora-api]].

**Se um dia a C4/C5 passar a chamar `publishEvent` explicitamente na própria transição**, os dois
caminhos coexistem sem duplicar NOTIFY de forma perigosa (o pior caso é um `NOTIFY` a mais, inofensivo
pelo desenho "relê sempre") — mas o certo é escolher um e apagar o outro, não os dois para sempre.

## A regra de visibilidade (R1) cabe numa comparação — é ISSO que resolve "motorista devolveu, para de receber"

`trips.driver_id` já é limpo pela própria transição `driver_assigned/driver_en_route → searching_driver`
(parte do contrato de C4) e NUNCA é limpo nos estados terminais. Então "o motorista vê enquanto é o
atribuído, perde ao devolver, continua vendo terminal se era o atribuído quando terminou" se resume a
`trip.driverId === meuAccountId` CHECADO NA HORA (não guardado). `visibility.ts::isTripVisibleTo` é essa
única comparação, igual à que `trips/driver-service.ts`/`passenger-service.ts` já fazem para o 404 do
REST — não reimportei de lá (fora da zona), mas é a MESMA regra, pequena o bastante para não duplicar
bug por engano.

Onde isso vira o comportamento do aceite: `onTripEvent` (route.ts) refaz essa checagem a CADA `NOTIFY`
para cada conexão inscrita naquele `tripId` — se a conta deixou de ser visível, **remove da assinatura
em silêncio e não envia o quadro**. Não precisa de um caminho especial "motorista devolveu": é a MESMA
checagem que roda sempre, e o `driver_id` já mudou por fora (C4). Provado em
`test/realtime-route.test.ts` ("C6: motorista que devolveu a corrida PARA de receber") com DUAS
transições depois da devolução (confirma que ele fica mudo, não só na próxima, nas seguintes também).

## `EventBus.onReconnect` — acréscimo em `jobs/event-bus.ts` (arquivo do C3/Vega A, mas de infra compartilhada)

`jobs/event-bus.ts` não tinha como saber "a conexão de escuta CAIU E VOLTOU" — só tinha `ready` (a
primeira vez). C6 precisa disso para `resync` (§4.2: "enviado quando o servidor perdeu avisos"). Acrescentei
`onReconnect(listener): () => void` na interface e na implementação (`everConnected` flag: só dispara
a partir da 2ª vez que `connect()` termina). Aditivo — `jobs/queue.ts`/`runner.ts` nem sabem que existe.
Provado com queda REAL (`pg_terminate_backend` pelo `application_name` da connection string, não
`client.end()` — isso simularia um fechamento ORDENADO, que não deve reconectar) em
`test/event-bus-reconnect.test.ts`.

## Três decisões menores que valem registrar

1. **`subscribe` não tem confirmação por desenho** (corrida visível e não visível respondem IGUAL: nada).
   Isso deixa uma corrida de teste genuína: entre "mandei `subscribe`" e "o handler assíncrono terminou
   de registrar", se o próximo `UPDATE` (e `NOTIFY`) da MESMA linha de teste chegar primeiro, o quadro se
   perde — SÓ em teste (produção nunca muda de estado nesse intervalo de milissegundos). Resolvido com
   um atraso fixo pequeno (`subscribeAndSettle`, 150 ms) depois de mandar `subscribe`, documentado como
   armadilha de TESTE, não do protocolo.
2. **Throttle de `trip.location` (≤1/2s): o PRIMEIRO ponto de uma corrida sempre sai na hora** (não há
   janela anterior para respeitar) — só o SEGUNDO em diante, dentro da mesma janela, coalesce. Testar
   "dois pontos rápidos = 1 quadro" bate nisso: o primeiro teste que escrevi falhou porque os DOIS pontos
   contavam como "primeiro" relativo a `lastLocationSentAtMs = 0`. Corrigido inserindo um ponto base
   antes de medir a coalescência.
3. **`VerifiedAccessClaims extends AccessClaims { exp }`** em `lib/token-crypto.ts`, não um `exp`
   obrigatório direto em `AccessClaims` — `AccessClaims` também é o tipo de ENTRADA de `signAccessToken`
   (assinar não sabe o `exp` ainda, ele nasce do `ttlSeconds` ali dentro). Só `verifyAccessToken` devolve
   o `exp` (sabido depois de decodificar). Ver [[feedback-ts-narrowing-por-closure-hoisted]] para o
   erro de compilação relacionado (hoisting, não este tipo) que apareceu ao ligar os dois.

## Como testar WS de verdade contra Postgres real (receita usada aqui)

- Banco de teste: **corrigida hoje** ([[project-m5-c4-nucleo-corrida-servidor]]) — `CREATE ROLE
  vuumbora_api LOGIN PASSWORD 'x'; GRANT USAGE ON SCHEMA public TO vuumbora_api;` ANTES de migrar,
  **nunca `GRANT ALL`**. Porta 5499 (livre, sem colidir com outras instâncias da squad rodando em
  paralelo — `netstat -ano | grep LISTENING` antes de escolher).
- `app.ts` real (`buildApp`) só para MINTAR tokens/criar a corrida pelo HTTP de verdade (registro,
  login, `POST /v1/trips`) — ele AINDA não registra `/v1/realtime`. Um `Fastify()` PRÓPRIO, minúsculo,
  só com `@fastify/websocket` + `registerRealtimeRoute`, é o servidor sob teste, `app.listen({port:0})`.
  Os dois falam com o MESMO pool/banco — o que está sob teste é o protocolo, não o roteamento HTTP.
- Cliente: o `WebSocket` GLOBAL do Node (undici), nunca `ws` como dependência de teste — mesmo padrão de
  `realtime-echo-route.test.ts`.
- Token de vida curta para testar vencimento/reautenticação: decodifica `sub`/`sid` de um `accessToken`
  REAL (login de verdade) e assina de novo com `signAccessToken(JWT_SECRET, {sub,sid}, 1)` — a SESSÃO
  no banco é real (`isSessionLive` passa), só o TTL do token é curto. `JWT_SECRET` exportado de
  `test/helpers/identity-kit.ts`.
- `registerRealtimeRoute` aceita `timings` (override de `authFrameTimeoutMs`/`heartbeatIntervalMs`/
  `locationThrottleMs`/`sessionRecheckIntervalMs`/`maxFramesPerSecond`) SÓ para teste — produção usa as
  constantes de `types.ts`. Sem isso, testar "fecha em 5s sem `auth`" ou "reconfere sessão a cada 60s" é
  inviável.
- `promoteToApprovedDriver` (copiado de `trip-lifecycle-routes.test.ts`) tem DOIS `UPDATE` em
  `driver_documents` (`submitted` → `approved` com `reviewed_by`/`expires_on`) — pular reto para
  `approved` não passa por `driver_approval_blockers()` do jeito que o gatilho de `drivers.status`
  exige (ele olha a trilha, não só o status final da linha). Esqueci isso na primeira cópia e caí num
  `23514 drivers_approval_blocked` só em testes que criam corrida com motorista de verdade.
- `cancelled`/`failed` por SQL direto (sem passar pela rota) exigem os CHECK companheiros:
  `cancelled_at`+`cancelled_by` e `failure_reason`, respectivamente — não dá para só `UPDATE ... SET
  status = 'cancelled'`.

## Bug real pós-costura: `EventBus.subscribe` concorrente travava o fechamento (02/12/2026)

Depois do Atlas costurar `app.ts`, a suíte INTEIRA do `apps/api` travava (sem erro) em qualquer teste
que construísse e fechasse dois apps (ex.: `admin-document-review.test.ts`). Causa, isolamento e
correção completos em [[feedback-eventbus-subscribe-concorrente-trava-fechamento]] — resumo: as três
chamadas de `subscribe()` (`trip_event`/`trip_location`/`account_revoked`) disparavam `LISTEN`
concorrente na mesma conexão; `close()` no meio deixava o socket em half-close permanente. Corrigido
numa fila serializada em `jobs/event-bus.ts`. **Provado por mutação**: revertendo a fila, a suíte volta
a travar (confirmado, não só suposto). Depois da correção: suíte inteira, 838/839 (a 1 falha é
`document-storage.test.ts`, de outra zona, nada a ver com C6).

## Pendências para o Órion (deixei explícito no handoff também)

- **Identidade no socket**: `authenticateRealtimeToken` reusa `verifyAccessToken`+`isSessionLive` do
  `requireAccount` — qualquer furo ali afeta os dois. O que é NOVO aqui: reconferência a cada 60s
  (`sessionRecheckIntervalMs`) e fechamento automático no vencimento do token sem reautenticação — os
  dois são cinturões a mais, não substituem a verificação do primeiro `auth`.
- **Visibilidade**: a MESMA checagem (`isTripVisibleTo`) protege REST (`trips/*-service.ts`) e WS — se um
  dia divergirem (alguém mudar uma e não a outra), o socket pode mostrar o que o REST escondeAria ou
  vice-versa. Não há teste cruzado que prove as duas em sincronia (são arquivos de zonas diferentes).

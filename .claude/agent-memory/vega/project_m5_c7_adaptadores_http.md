---
name: project-m5-c7-adaptadores-http
description: M5 fatia C7 (02/12/2026) — createRealtimeConnection, TripRealtimePort com resync+polling, PassengerRidePort/DriverTripPort/DriverOfferPort/DriverLocationPort http reais, fila persistente de posição; gaps reais do contrato (quote sem availability/pickupEtaS, rate/share sem rota), fix em infra compartilhada (authed-requester, server-error)
metadata:
  type: project
---

Entregue em 02/12/2026, sem commit (o Atlas commita). Zona: `packages/api-client/**` e seus testes —
`apps/api`, `apps/driver`, `apps/passenger` NÃO foram tocados. Fonte: `docs/plano-m5.md` §11/§12 linha
C7 + o código do servidor (`apps/api/src/{trips,dispatch,realtime}/**`, lido no mesmo dia — onde
divergem do plano, o código manda). `npm run check` verde (todo o monorepo) e `npm test -w
@vuumbora/api-client`: 576/576.

## Arquivos novos

`trip/realtime-http.ts` (`createRealtimeConnection`), `trip/realtime-subscription.ts`
(`createTripRealtimeSubscriber`), `trip/trip-errors.ts` (catálogos espelhando as rotas),
`passenger/ride-http-adapter.ts`, `driver/ride-http-adapter.ts` (trip+offer+history),
`driver/location-http-adapter.ts`, `driver/location-sender.ts` (fila persistente). Dois ajustes
ADITIVOS em infra compartilhada: `http/authed-requester.ts` ganhou `AuthedCall.headers?` e
`.nullable?`; `server-error.ts` passou a ler `error.fields` do envelope quando presente.

## Os dois ajustes em infra compartilhada — por que foram necessários, não escolha de estilo

**`nullable?: boolean` em `AuthedCall`.** `once()` só sabia dizer "sucesso" (qualquer `data` não-nulo
que `parse` aceitasse) ou "resposta inesperada" (`parse` devolve `null`) — **não tinha como expressar
"o servidor mandou `data: null` e isso É o sucesso"**. As TRÊS rotas `current()` (`GET /v1/trips/
current`, `/v1/driver/trips/current`, `/v1/driver/offers/current`) são exatamente isso: "sem corrida/
oferta agora" é `{ok:true, data:null}`, não um erro. Sem o `nullable`, qualquer uma delas virava
`unknown` sempre que não houvesse nada — ou seja, sempre que o app abrisse sem corrida em andamento (o
caso mais comum). Fix: se `call.nullable===true` e o `data` cru do envelope é literalmente `null`,
devolve sucesso com `null` SEM chamar `parse` — `parse` continua só decidindo "isto que não é nulo é
válido ou é lixo". Chamada: `request<DriverTripSnapshot | null>({..., parse: parseDriverTripSnapshot,
nullable: true})` (o tipo explícito é necessário — TS infere `T` de `parse`, que devolve `T|null`
onde T é o tipo NÃO-nulo).

**`error.fields` lido direto do envelope em `apiErrorFromServerReply`.** M3/M4 sempre tiveram um `code`
por campo (`cnh_without_ear` → sempre `cnh.ear`) — por isso `fieldsOfCatalog` (mapa estático
`code→campo`) bastava. As rotas de corrida do M5 (`passenger-service.ts`/`driver-service.ts`) usam
`code: 'validation_failed'` FIXO para QUALQUER campo (`pickupCode`, `reason`, `from`, `cursor`,
`paymentMethodId`...) e mandam o nome do campo certo em `error.fields` na resposta — um mapa estático
por `code` não tem como escolher entre eles (o `code` é sempre o mesmo). Fix em `kindForStatus`: se o
envelope tem `fields` (objeto com valores string), usa ELE como fonte da verdade; senão, cai no
comportamento antigo (catálogo por `code`). Aditivo — nenhum teste existente de M3/M4 envia `fields` no
corpo, então nada mudou para eles. Provado com `validation_failed` + `fields: {paymentMethodId: '...'}` em
`passenger-ride-http.test.ts`.

## Protocolo do socket real — divergências do plano confirmadas no código (02/12/2026)

- `ServerFrame.sentAt`/`.serverTime` (`apps/api/src/realtime/types.ts`) são **epoch ms** (`Date.now()`
  cru no JSON), não ISO — mas `RealtimeServerEvent` do api-client (`trip/types.ts`) é ISO em tudo, como
  o resto do pacote. `realtime-http.ts::parseServerFrame` é quem converte na fronteira
  (`new Date(ms).toISOString()`); nenhuma camada acima vê o número.
- `handleSubscribe` do servidor **nunca responde nada, nem ecoa o estado atual** — ao contrário do mock
  (`realtime-mock.ts`, que ecoa via `TripStore.subscribe`). Por isso toda a ressincronização ("ao
  assinar", "ao reconectar", "ao ver `resync`") é feita pela PORTA (`realtime-subscription.ts`), nunca
  pela conexão: cada uma dessas três situações dispara um `status()` REST próprio.
- `ServerFrame` **não tem `offer.created`/`offer.revoked`/`driver.availability`** — só `auth.ok`/
  `trip.status`/`trip.location`/`resync`/`ping`. `createRealtimeConnection` por isso só produz
  `RealtimeConnection<never>` (nunca o `TExtra` que o contrato do motorista previa,
  `DriverRealtimeConnection = RealtimeConnection<DriverRealtimeServerEvent>`,
  [[project-m5-c0-contrato-corrida]]). `DriverOfferPort.subscribeOffers` (http) é **polling puro** de
  `GET /v1/driver/offers/current` (2 s — a oferta vive só 15 s, §5.4), sintetizando `offer.created`/
  `offer.revoked` ao comparar leituras consecutivas — não distingue "oferta expirou" de "outro motorista
  aceitou" (as duas viram `offer.revoked` com um `reason` de melhor esforço). **Pendência real para
  quem fizer C5+C6 de push de oferta:** se um dia o socket ganhar esses quadros, dois caminhos
  (polling+socket) coexistirem sem dedupe é o próximo bug óbvio — escolher um e apagar o outro.
- `/v1/realtime` **ainda não está registrado em `app.ts`** (confirmado por `grep registerRealtimeRoute
  apps/api/src/app.ts` → vazio) — a fatia C6 escreveu a rota mas não a ligou (documentou isso no próprio
  `route.ts`: "ver o handoff para o trecho exato de registro"). Minha prova contra servidor real (ver
  abaixo) teve que montar um `Fastify()` PRÓPRIO só com `registerRealtimeRoute`, mesma receita do C6
  ([[project-m5-c6-websocket-realtime]]). **Isto bloqueia C9/C10 de testar o socket contra `buildApp`
  até alguém (o dono de `app.ts`, hoje C4) registrar a rota.**

## `quote()` — gap real, resolvido pela Nova com N23 (02/12/2026, depois do handoff inicial)

`PassengerRidePort.quote()` promete `CategoryQuote.availability`/`.pickupEtaS` POR CATEGORIA desde a
F08 (22/11/2026, [[project-contratos-corrida-api-client]]) — mas o único endpoint real que calcula
preço (`POST /v1/quotes`, M4 G3/G4) nunca computou os dois (dependeriam do despacho rodar ANTES de a
corrida existir, o que nunca foi construído — nem no M5). Não é lacuna desta fatia: é um gap que existe
desde a F08 e só ficou visível agora porque C7 é a primeira vez que alguém tenta implementar `quote()`
contra infraestrutura real.

**Minha primeira entrega usou um valor-placeholder fixo (`FALLBACK_AVAILABILITY='high'`,
`FALLBACK_PICKUP_ETA_S=300`) — a Nova corrigiu isso ANTES de commitar, e a regra que ela gravou vale
para qualquer fatia futura: campo sem fonte de dado vira `'unknown'`/`null` no TIPO, nunca um valor
plausível com cara de medido.** Um valor neutro mas do MESMO tipo do dado real (`'high'` é um
`CategoryAvailability` válido; `300` é um `number` válido) engana justamente quem checa o TIPO, não o
código-fonte — o primeiro que ligar esse campo numa tela não tem como saber, só olhando o tipo, que
aquele número nunca foi medido. Fix aplicado (`passenger/types.ts`): `CategoryAvailability` ganhou
`'unknown'`; `CategoryQuote.pickupEtaS: number` SAIU, entrou `pickupEtaRangeS: {min,max} | null`
(faixa, nunca minuto exato — e por quê: mesmo com a Matrix o número exato mentiria, porque o despacho é
sequencial e a estimativa de PRÉ-pedido ignora as recusas pelo caminho, até 180 s de ofertas). A Matrix
fica FORA da cotação de propósito: o teto de chamadas por minuto é o MESMO do despacho (caminho
crítico) — uma cotação por segundo consumiria esse teto e derrubaria a atribuição de motorista por uma
estimativa de pré-pedido. `passenger/mock-adapter.ts` ajustado em consequência: o mock CONTINUA com
dado plausível de demonstração (`'high'`/`'low'`, ele realmente "mede" dentro do seu próprio modelo),
só que `pickupEtaS` da fixture virou o CENTRO de uma faixa de 60 s (`PICKUP_ETA_RANGE_STEP_S`, mesmo
passo de arredondamento do motorista em `driver/mock-adapter.ts::PICKUP_ETA_STEP_S` — não importado de
lá, duplicado localmente: `passenger/**` nunca importa `driver/**`).

Quem vai calcular os dois campos de verdade é uma fatia nova (C5b, fora do meu escopo). Os dois arquivos
do app do passageiro que pareciam usar o campo (`apps/passenger/src/sim/rideSimulator.ts`,
`src/dev/useDevResumeSeed.ts`) **não precisaram de ajuste** — conferido por grep e por leitura: os dois
só leem `.quoteId`/`.categoryId` do resultado de `quote()`, nunca `.pickupEtaS`/`.availability`.

## `rate()`/`share()` — sem rota real (C11/C12), nunca fingem sucesso

Confirmado por grep (`rating|favorite-driver|/sos|/share` em `apps/api/src/{trips,dispatch,routes}`):
NADA existe ainda. `createPassengerRideHttpAdapter.rate()`/`.share()` devolvem
`{kind:'unavailable', retryable:true, code:'not_implemented_yet'}` sem nunca chamar `fetch` (provado no
teste: `calls.length === 0`). `FavoriteDriverPort`/`SafetyPort`/`DriverPreferencesPort` também ficaram
sem adaptador `http` — mesmo motivo, sem rota para apontar.

## Fila de posição (`location-sender.ts`) — decisões não óbvias

Mesmo padrão de fila do B-8c do `SessionManager` (leitura-modificação-gravação dentro de uma fila de
escrita única; um só `flush` em voo por vez,
[[project-api-client-identity-a2]]/[[project-api-client-m2-m4-b8]]). Erro TRANSITÓRIO
(`network`/`unavailable`/`rate_limited`/`unknown`) mantém o lote na fila; erro DEFINITIVO
(`unauthorized`/`forbidden`/`validation`/`not_found`/`conflict`) descarta o lote — sem isso, um corpo
que o servidor sempre vai recusar (ou uma sessão morta) travaria a fila PARA SEMPRE nesse lote, e nenhum
fix novo saía nunca. Fila cheia descarta os MAIS ANTIGOS (o rastro de horas atrás vale menos que
continuar capturando agora). `enqueue()` nunca é bloqueado pela leitura do que sobrou de uma execução
anterior — ela faz `queue = [...persisted, ...queue]` quando termina de carregar, nunca sobrescreve o
que já foi enfileirado nesta execução.

## Como testar de novo / reproduzir

`npm test -w @vuumbora/api-client` (576/576) + `npm run check` (monorepo inteiro, inclusive
`apps/api`/`apps/driver`/`apps/passenger` que tinham mudanças concorrentes de outras instâncias — todas
passaram). Testes novos: `test/realtime-connection-http.test.ts` (socket FALSO, nunca sobe rede —
backoff, batimento, reconexão re-assinando, 401 nunca chama refresh sozinho),
`test/trip-realtime-subscription.test.ts` (dedupe por `seq`, referência compartilhada por corrida, e o
cenário do §11 — queda simulada com DUAS transições perdidas, a reconexão entrega o estado FINAL sem
repetir `seq`), `test/location-sender.test.ts`, `test/passenger-ride-http.test.ts`,
`test/driver-ride-http.test.ts` (`fetch` falso, mesmo padrão de `driver-onboarding-http.test.ts`).
**Provado por mutação** (não só teste verde): desliguei a condição de dedupe do `seq` em
`realtime-subscription.ts` (`if (false && ...)`), vi o teste de dedupe falhar de verdade (seq repetido
aparecendo), revertido. Os demais testes novos NÃO foram provados por mutação nesta sessão — são teste
unitário com fixture minha, não confundir com o nível acima.

**Não provado contra o servidor real nesta sessão** (ao contrário da A2/M2-M4-B8, que tinham script
fora do repo rodando a API de verdade): o escopo e o tempo não cobriram montar Postgres + `buildApp` +
o `Fastify()` extra do realtime para os caminhos novos desta fatia. Ficou como PENDÊNCIA explícita no
handoff — quem for integrar C9/C10 de verdade (ou a Íris no C8) precisa dessa prova antes de confiar
no caminho feliz ponta a ponta.

## Armadilha de teste: timers reais pendurados travam o `node:test`

Toda conexão criada por `createRealtimeConnection` fica com `setTimeout`/`setInterval` reais vivos
(reconexão, batimento) até `close()`. Um teste que nunca chama `close()` deixa o processo do `node --test`
vivo PARA SEMPRE (o runner espera o event loop esvaziar, não força saída) — a suíte não falha, ela
TRAVA (achei isso rodando `npx tsx --test` e o comando foi para 120s sem nenhuma linha de saída). Fix:
`afterEach` registrando toda conexão criada por um `setup()` de teste e fechando todas no fim. Vale para
qualquer teste futuro desta conexão: sempre fechar, nunca deixar pendurado.

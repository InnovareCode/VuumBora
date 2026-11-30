---
name: project-contratos-corrida-api-client
description: Fatia F08/A5 + D-12 (código de embarque na TripStore, 27/11) — portas de cotação/corrida/oferta/disponibilidade/posição/tempo real no api-client, mocks, a correção da máquina de estados por ATOR, a privacidade do embarque E destino na oferta (R1-R8 da reconferência) e armadilhas de teste do pacote. Ler antes de tocar em packages/domain ou packages/api-client/src/{trip,passenger,driver}.
metadata:
  type: project
---

Entregue em 22/11/2026, em DUAS rodadas: a primeira (commit `292c230`, foi para `fatia/f08`, NÃO entrou na
`main` — veredito da Nova foi AJUSTES) e a segunda (mesma sessão, sem commit) que corrige os achados da
conferência (`docs/contratos/conferencia-f08-nova.md`). Se for retomar isso, leia esse documento primeiro —
é a fonte da verdade de "por que o contrato é assim".

## O que mudou da 1ª para a 2ª rodada (não repita os defeitos)

**A1 — cancelamento depende do ATOR, não só do estado.** `cancelTrip`/`isTripCancellable` em
`packages/domain/src/trip-lifecycle.ts` agora têm uma tabela `CANCELLABLE_FROM: Record<CancelActor,
TripStatus[]>`: passageiro/admin/sistema cancelam de `requested` a `driver_arrived`; motorista SÓ cancela a
partir de `driver_assigned` (senão qualquer motorista cancelava o pedido de qualquer passageiro só sabendo
o `tripId`, antes de ser atribuído). Os testes de 1ª rodada (`trip-lifecycle.test.ts`,
`driver-ride-mock.test.ts`) tratavam "motorista cancela em `requested`/`searching_driver` mata a corrida"
como CERTO — eram o próprio bug, inverter sempre que algo parecido aparecer.

**A2 — a volta pra busca tem que limpar o motorista exibido.** No `api-client`, o resumo do motorista
(`TripDriverSummary`) NÃO fica mais na `TripStore` compartilhada (que só sabe `assignedDriverId`, uma
string opaca) — fica num `Map` LOCAL do mock de passageiro (`driverSummaries`), e só é exposto por
`driverSummaryFor()` quando o status atual está no conjunto `DRIVER_ASSIGNED_STATUSES`
(`trip/mock-store.ts`). Fora dali, o mapa é limpo (lazy) e `driver` nunca aparece no snapshot.

**A3 — a corrida só é visível ao motorista ATRIBUÍDO.** Cada `createMockDriverRidePort({ driverId? })` é
UMA instância = UM motorista. `DriverTripPort` (status/subscribe/arrived/start/complete/cancel) sempre
confere `store.get(tripId)?.assignedDriverId === driverId` antes de fazer qualquer coisa; se não bate,
`404 not_found` — nunca `403` (não confirma que a corrida existe para quem não é dela). `subscribe`
reconfere a cada evento entregue (não só na hora de assinar), porque o motorista pode PERDER a atribuição
no meio do caminho (cancelou, ou outro assumiu).

**A4 — idempotência com "fingerprint" do corpo.** `trip/idempotency.ts` guarda `{ fingerprint, result }`
por chave; cada operação calcula `fingerprint({ tripId, ...input })` (JSON com chaves ordenadas,
`sortDeep`) e compara: mesma chave + mesmo corpo = devolve o resultado cacheado; mesma chave + corpo
DIFERENTE = `409 conflict` (`reason: 'idempotency_key_reused'`). Aplicado em `request`, `cancel` (dos dois
lados), `accept`, `arrived`, `start`, `complete`.

**B1 — cotação é POR CATEGORIA.** `Quote { categories: CategoryQuote[] }`, cada `CategoryQuote` com o
PRÓPRIO `quoteId`/`expiresAt` (não um `quoteId` único pra cotação inteira). Categoria DESLIGADA (Entrega,
Motorista mulher até D-08) nem aparece na lista — isso é diferente de `availability: 'none'` ("sem
motorista agora"), que NÃO bloqueia o pedido (só avisa).

**B2 — `request` não avança sozinho.** A corrida nasce em `requested` (não mais auto-transicionada pra
`searching_driver`) — por causa do Pix antes da corrida (S5). Quem avança é sempre `control` (ou, no fluxo
com motorista, o próprio `accept()`).

**B4 — snapshot por PERFIL, não um tipo só.** `TripBaseSnapshot` (raiz, `trip/types.ts`) só tem
`tripId`/`status`/`seq`. `PassengerTripSnapshot` (com `driver?`) mora em `passenger/types.ts`;
`DriverTripSnapshot` (com `pickup`/`destination`/`categoryId`/`estimatedPayout`/`passenger?`) mora em
`driver/types.ts`. Nunca junte os dois de novo — é assim que o código de cada perfil não enxerga o que só o
outro lado pode ver.

**B5 — `seq` só de ESTADO, e a porta ressincroniza.** O evento `location` carrega o `seq` do estado EM
VIGOR (não incrementa — olhe `mock-store.ts`, `emitLocation` não chama `record.seq += 1`). `subscribe`
entrega IMEDIATAMENTE um evento `status` com o estado atual ao ser chamado (replay síncrono dentro do
próprio `store.subscribe`) — é isso que "ressincronização mora na porta" significa na prática.

**B6 — `reason` tipado SEM tocar `ApiErrorKind`.** `ApiErrorKind` (`packages/api-client/src/index.ts`)
continua com `reason: string` — não editei, porque `identity`/`waitlist` dependem dele com valores
arbitrários do servidor. A segurança de tipo mora em `trip/result.ts`: uma função construtora POR OPERAÇÃO
(`quoteConflict`, `requestConflict`, `cancelConflict`, `acceptConflict`, `availabilityConflict`,
`driverActionConflict`), cada uma com um PARÂMETRO de união fechada — não genérico. Um `reason` que não
está na união não compila.

## Decisão do dono sobre o embarque (chegou DEPOIS da conferência, durante a correção)

`docs/decisoes-do-dono.md`, "Complemento: o embarque na oferta é só o bairro" (22/11/2026): `RideOffer`
(domain/driver) tem `pickup: ApproximatePlace` (`@vuumbora/domain`: `{ neighborhood, approximatePoint }`,
`toApproximatePlace()` arredonda pra 2 decimais) + `pickupDistanceM`/`pickupEtaS`. `destination` continua
`Place` completo (destino visível é decisão DISTINTA, de 18/11). O endereço e o ponto exatos só existem no
`DriverTripSnapshot`, depois do aceite, filtrado pela guarda A3. Teste que prova isso:
`driver-ride-mock.test.ts`, "motorista que RECUSOU/PERDEU a oferta nunca recebe o endereço exato" — usa
`status()` 404 como prova (já que `RideOffer` nunca teve o exato pra começar).

## Arquitetura que NÃO mudou (ainda vale)

- `trip-lifecycle.ts` mora na RAIZ do domínio, não em `./passenger`: `apps/driver` nunca pode importar
  `@vuumbora/domain/passenger` (`check-boundaries.mjs` bloqueia por regex no especificador do import). Regra
  geral: toda vez que uma função de `TripStatus` precisar valer para os dois perfis, ela vai na raiz.
- `packages/api-client/src/trip/` é neutro (nem "passenger" nem "driver" no caminho) — importável pelos
  dois sem violar boundary.
- `control` (não um timer escondido) é quem avança o mock — `control.advance(tripId, to)`,
  `control.cancel(tripId, actor)`, `control.setDriverSummary(tripId, summary)` (passageiro),
  `control.offer/takeOffer/expireOffer/setPickupCode/setVerificationStatus/setDocumentExpired` (motorista).
  Evita teste com `sleep` (ver [[feedback_corrida_sem_sleep_e_ferramentas]]) e dá à Lyra o ponto exato pra
  plugar a cadência do `rideSimulator.ts` (2600ms por etapa) — roteiro no README do `api-client`.
- Armadilha do self-loop: `cancelRide('draft', actor)` não pode chamar `transitionRide('draft','draft')`
  (não existe no grafo) — tratar como identidade direta, não como transição.
- `createTripStore()` pode ser compartilhada entre `createMockPassengerRidePort({store})` e
  `createMockDriverRidePort({store})` pra testar os dois lados juntos — é como A1/A2/A3 e os 5 cenários da
  sonda da Nova viraram testes permanentes (`driver-ride-mock.test.ts`, "cenários da sonda da Nova").

## 3ª rodada — reconferência da Nova sobre `c5f8fa0` (22/11/2026, R1–R8)

Nova reconferiu a 2ª rodada e achou 7 regressões/defeitos novos (R1-R7) + 1 ponto de texto (R8). Todos
corrigidos na mesma sessão, sem commit ainda (branch `fatia/f08-v2`). Os cenários 1b, 4b, 6, 7, 9c/9d, 10 e
11 da sonda dela viraram teste permanente (ver `driver-ride-mock.test.ts`/`passenger-ride-mock.test.ts`,
procurar pelo número do cenário no nome do teste).

- **R1 — motorista atribuído não sabia que o passageiro cancelou.** Causa raiz: `DRIVER_ASSIGNED_STATUSES`
  (`trip/mock-store.ts`) não incluía `'cancelled'`, então `setStatus` limpava `assignedDriverId` ao MATAR a
  corrida, igual fazia ao voltar pra busca — e aí a guarda A3 (`assignedTripInfo`) passava a tratar o
  PRÓPRIO atribuído como estranho. Fix: incluir `'cancelled'` no set. Útil distinguir sempre: "a corrida
  perdeu o motorista" (volta pra busca) ≠ "a corrida morreu com o motorista atribuído" (ele continua
  sabendo o desfecho).
- **R2 — resumo do motorista (nome/placa) vazava pro motorista seguinte.** Causa raiz:
  `driverSummaries` era `Map<tripId, summary>` — a limpeza só rodava quando ALGUÉM lia o snapshot durante a
  busca (lazy); sem essa leitura, o resumo de A sobrevivia e era servido como se fosse de B. Fix: virou
  `Map<driverId, summary>`, resolvido por `record.assignedDriverId` (que já vem certo da `TripStore`).
  `setDriverSummary` ignora em silêncio se `summary.driverId !== assignedDriverId` atual. Efeito colateral:
  `MockPassengerRideControl.advance` ganhou 3º parâmetro opcional `assignedDriverId` — sem ele, "ir pra
  `driver_assigned`" não atribui ninguém na store e nenhum resumo nunca aparece. Regra geral: **dado
  derivado de "quem está atribuído" nunca pode viver numa chave própria (`tripId`) separada da fonte da
  verdade (`assignedDriverId` na store)** — sempre resolver pela fonte, nunca espelhar.
- **R3 — `start()` checava o código ANTES de checar atribuição.** Causa raiz: `pickupCodes`/`startAttempts`
  eram lidos antes de `assignedTripInfo`. Como o `tripId` vai em TODA `RideOffer` (até pra quem recusa), um
  motorista NÃO atribuído conseguia gastar as tentativas do atribuído (ou até ser 429 no lugar de 404). Fix:
  ordem passou a ser 404 (não atribuído) → 409 (fase errada) → 400 (código errado) → 429 (muitas
  tentativas). Regra: **toda vez que uma ação tiver um recurso compartilhado por instância (aqui,
  `Map<TripId,...>` dentro do mock de UM motorista) e uma guarda de atribuição, a guarda vem SEMPRE antes de
  tocar o recurso** — senão quem não devia nem chegar lá já deixou rastro nele.
- **R4 — quem aceita a própria oferta recebia `offer.revoked` dela.** Causa raiz: o vigia da oferta
  (`store.subscribe` dentro de `offer()`) só era desligado DEPOIS das duas transições do aceite
  (`driver_assigned` + `driver_en_route` automático); a segunda transição disparava o próprio vigia, que lia
  "saiu de `driver_assigned`" como revogação. Fix: `record.resolved = true; record.stopWatching();` ANTES
  das duas chamadas a `store.setStatus`, não depois. Regra: **ao fazer duas mutações de estado em sequência
  que um observador próprio escuta, desligue o observador antes da PRIMEIRA, não depois da ÚLTIMA** — o
  observador não sabe que "ainda tem uma segunda vindo".
- **R5 — embarque sem bairro vazava o endereço.** Causa raiz: `toApproximatePlace` (`domain/src/geo.ts`)
  caía em `place.label` quando faltava `neighborhood`; se `label` é o próprio endereço (mock, ou
  geocodificador real sem bairro), o "aproximado" virava o exato. Fix: cai num texto neutro fixo
  (`"Bairro não informado"`), nunca em campo que pode conter o endereço.
- **R6 — idempotência do cancelamento do passageiro não incluía `tripId` na impressão.** Causa raiz:
  `fingerprint(input)` em vez de `fingerprint({ tripId, ...input })` — a mesma chave usada em DUAS corridas
  com o mesmo `input` (ex.: `{}`) batia no cache e devolvia o resultado da corrida ERRADA. O lado do
  motorista já fazia certo; só faltou espelhar. Regra: **toda fingerprint de idempotência por recurso tem
  que incluir o ID do recurso**, nunca só o corpo da chamada.
- **R7 — `setAvailability` recusava ficar OFFLINE com documento vencido/conta não aprovada.** Causa raiz:
  as checagens de aprovação valiam pra `online`/`offline` igual. Fix: só dentro do `if (input.online)`.
  Regra: **toda guarda de elegibilidade é sobre ENTRAR num estado, nunca sobre SAIR dele** — sair tem que
  funcionar sempre, senão a conta trava sem saída.
- **R8 (texto, sem código):** documentar que a porta ressincroniza também ao reconectar/ver buraco (não só
  ao assinar) e que o `http` futuro transforma `reason` desconhecido em `kind: 'unknown'`.
- **D-09 (não bloqueia, mas corrigido):** fixture de Pet nascia `enabled: true`; o plano-mestre diz "Pet e
  Entrega nascem desligadas". Testes que precisam de Pet ligam por `control.setCategoryEnabled('pet', true)`.
- **Decisão do dono, chegada DEPOIS da reconferência:** `RideOffer.destination` também virou
  `ApproximatePlace` (igual `pickup`) — antes era `Place` completo. `pickupDistanceM`/`pickupEtaS` passaram
  a arredondar (100 m / 1 min) na oferta.
- **Armadilha de teste que custou 2 iterações:** `quotedAndRequested()` (helper do
  `passenger-ride-mock.test.ts`) usa uma idempotencyKey FIXA (`'key-setup'`) — chamá-la duas vezes no MESMO
  `mock` colide (fingerprints diferentes por `quoteId`, cache já ocupado) e o segundo `assert.ok(...)` falha
  com uma mensagem genérica, não com o sintoma do teste. Sempre que precisar de duas corridas no mesmo mock,
  escreva um helper local com chave de pedido variável.
- **Outra armadilha:** pontos de teste como `{ latitude: -5.8, longitude: -35.2 }` já são "redondos" a 2
  casas — `notDeepEqual(approximatePoint, original)` passa despercebido como falso positivo se o ponto
  original não tiver mais casas decimais que o arredondamento. Usar sempre pontos com 4+ casas nos fixtures
  que testam arredondamento.

## D-12 — código de embarque obrigatório (27/11/2026, sem commit, pedido do Atlas)

Dono decidiu em 22/11: PIN em todas as categorias. Decisões que não estão óbvias no código:
- **O código mora na `TripStore`** (`setPickupCode`/`pickupCode`), não num `Map` por mock: é estado da
  corrida e, com a store compartilhada, o que o passageiro vê TEM que ser o que o `start` confere (lição do
  R2: fonte única). Fica FORA de `get()`/`snapshot()` de propósito, para nenhum snapshot montado do registro
  carregar o código sem pedir por nome.
- Quem gera: `request` do passageiro; o `offer` do motorista só quando a corrida ainda não tem código (mock
  só do motorista). Teste "offer sempre sobrescreve" é o que protege isso.
- Um código por corrida, estável na reatribuição: o código só é dito em `driver_arrived`, e dali a corrida
  não volta para a busca.
- Falta/formato inválido = 400 ANTES do 404 e FORA do cache de idempotência (validação do corpo, não conta
  tentativa); errado = 400 depois do 409 e conta. Mensagens diferentes em `fields.pickupCode`.
- Regra (formato `^[0-9]{4}$` e fases visíveis) em `packages/domain/src/pickup-code.ts`, raiz do domínio.
- Gerador do mock (`trip/pickup-code.ts`) cai em `Math.random` sem `crypto` (Hermes) — o oposto de
  `installation-id.ts`, de propósito: o passageiro roda o mock no app.
- Ramo "corrida sem código" era mutante EQUIVALENTE (inalcançável): virei `pickupCode !== store.pickupCode()`,
  que falha fechado por construção. Mutante que sobrevive pode ser código morto, não teste fraco.

## Não feito (fora do pedido, fica para quem pedir)

Motorista favorito (§6.3) e pagamento/ledger (§6.4 segunda metade) — aditivos, não quebram nada se entrarem
depois. `GET /v1/categories` real (nomes vêm do mockup ainda).

## Como testar

`npm test -w @vuumbora/domain` (82 testes em 27/11, depois da K0) e `npm test -w @vuumbora/api-client` (426, inclui
identidade e a K0). Na K0, `not_eligible` virou `document_expired` e `journeyPort.verification()` saiu (ver [[project-k0-contratos-m3-m4]]). `npm run check` pode estar vermelho em `packages/ui` por trabalho CONCORRENTE de outro agente
— não é desta fatia; `check:boundaries` isolado é o que importa aqui e estava ok nas duas rodadas.

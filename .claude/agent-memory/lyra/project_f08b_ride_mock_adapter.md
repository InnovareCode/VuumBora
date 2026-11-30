---
name: project_f08b_ride_mock_adapter
description: F08b (22/11/2026) — simulador da corrida do passageiro trocado pelo mock de @vuumbora/api-client/passenger, cartão de oferta do motorista só com bairro; decisões, armadilha de timing e o que foi provado.
metadata:
  type: project
---

Fatia F08b: `apps/passenger/src/sim/rideSimulator.ts` parou de chamar `transitionRide` direto e passou a
dirigir `control` do mock de `@vuumbora/api-client/passenger` (`createMockPassengerRidePort`, singleton em
`apps/passenger/src/ride/passengerRideClient.ts`). Cartão `apps/driver/src/components/home/NewRideOfferCard.tsx`
passou a seguir a decisão do dono de 22/11 (embarque e destino só o bairro).

**Ciclo de import quebrado por injeção de callback, não por reestruturar quem chama quem.** A store
(`useRideRequestStore`) e o simulador se importavam um ao outro (aviso do Metro). Solução: o simulador NUNCA
importa a store — `startRideSimulation(input, callbacks)` recebe os setters que precisa como funções simples;
a store monta esses callbacks inline com o próprio `set`/`get` ao chamar. Só a store importa o simulador, nunca
o contrário. Padrão reaproveitável sempre que dois módulos precisam agir um sobre o outro sem um "saber" do
outro.

**A entrada em `searching_driver` TEM que continuar síncrona e local, não pode esperar o mock.**
`port.quote`/`port.request` são assíncronos (resolvem em microtask, mesmo sem latência real); mas
`confirmacao.tsx` chama `requestRide()` e `router.replace('/buscando')` nas MESMAS duas linhas, e
`buscando.tsx` olha `phase` no PRIMEIRO render e manda pra Home se não for `searching_driver` ainda. Por isso
a store ainda faz a transição `draft→requested→searching_driver` com `transitionRide` local e síncrono (igual
antes); só a partir daí o simulador cria a corrida "de verdade" no mock (assíncrono) e, ao concluir, avança o
MESMO mock pra `searching_driver` ANTES de assinar — pra não entregar um evento `status:'requested'` que
faria a fase andar pra trás por um instante. Daí em diante (driver_assigned → completed) tudo é
reativo — projeta `TripEvent.status` pra `phase` via `port.subscribe` — porque essas transições acontecem
enquanto o passageiro só está OLHANDO a tela (efeito React reage à mudança, não corrida contra navegação
síncrona de um clique).

**Cancelar via `port.cancel` real, progredir via `control`.** `cancelSearch()` da store chama
`cancelActiveRide()` (porta REAL do passageiro — quem cancela é o passageiro de verdade), não `control.cancel`
(isso é só pra simular OUTRO ator, ex. motorista). Sequência importa: capturar `tripId` ANTES de
`stopRideSimulation()` (que zera `activeTripId`), senão perde a referência.

**Ordem assinatura×avanço no desfecho:** ao chegar a 100% de progresso, `control.advance(tripId,'completed')`
tem que rodar ANTES de `unsubscribe()` — senão o evento `status:'completed'` nunca chega na store e a tela
nunca navega pra P10.

**Categorias desligadas (D-08/D-09, Pet/Entrega/Motorista mulher) NÃO existem no `quote()` do mock** — a Home
do passageiro deixa escolher as 5 mesmo assim (dado pré-existente, não mudou nesta fatia). Fallback: se a
categoria escolhida não vier na lista de `quote()`, usa a 1ª categoria habilitada só pra materializar um
`tripId` e dar cadência à simulação — nada disso aparece na tela (preço/nome da categoria sempre vêm do
`mockRideCategories.ts` local, nunca do `quote()`). Emite `console.warn` (`[ride] categoria "X" está
desligada...`) pra não esconder o descompasso. PENDÊNCIA pro dono/Nova: ou a Home filtra essas 3 categorias
enquanto D-08/D-09 não resolvem, ou o mock da passagem é configurado com `control.setCategoryEnabled` — não
decidi sozinha, só documentei.

**`AssignedDriverInfo` ganhou `driverId`** (`mockDriverAssignment.ts`) — antes só tinha `name`/`rating`/etc.;
o mock exige um id pra `control.advance(tripId,'driver_assigned', driverId)` e `control.setDriverSummary`.

Provado no navegador (Playwright, `playwright-skill`, Chromium): fluxo completo cadastro→P03→P10 com
timings batendo a cadência (2600ms/passo, 500ms/tick), cancelamento em P07 (sem motorista) E em P08 (com
motorista atribuído) sem vazar timer/assinatura, categoria desligada (Pet) completando a corrida com o aviso
no console. NÃO testado: Firefox/WebKit, app nativo (só web), e a API real (não existe adaptador `http` para
corrida ainda).

**Atualização (mesmo dia): Atlas pediu redesenho — "é a cotação que manda", sem fallback silencioso.**
Depois da 1ª entrega, o Atlas decidiu que a Home NÃO deveria deixar escolher Entrega/Pet/Motorista mulher (a
pendência que eu tinha levantado) — a lista de categorias virou 100% dirigida pela cotação real
(`port.quote`), e o fallback de categoria desligada foi REMOVIDO (antes "caía pra outra categoria só pra ter
um tripId"; agora não existe mais esse caminho).

- `apps/passenger/src/data/mockRideCategories.ts` (lista fixa com preço/eta fabricados) virou
  `rideCategoryDisplay.ts` — só nome+ícone por `categoryId`, com fallback pra categoria desconhecida
  (nunca quebra a tela). Preço/eta sempre vêm da `CategoryQuote` viva.
- Store ganhou `quoteStatus` (`idle|loading|ready|error`) + `quoteCategories` (da `port.quote`, disparada por
  `setDestination`) + `requestedCategory` (a `CategoryQuote` EXATA usada no `port.request` — é dela, não da
  seleção atual, que o recibo tira o preço: por isso o recibo sempre bate mesmo que a pessoa troque de
  categoria DEPOIS de pedir).
- `rideSimulator.ts` simplificou: não chama mais `port.quote` nem escolhe categoria — só recebe o `quoteId`
  já escolhido e chama `port.request` direto. Sem quoteId válido (cotação vencida/categoria desligada entre a
  cotação e o pedido), `onRequestFailed` leva a fase a `failed` (transição válida de `searching_driver`) em
  vez de ficar presa numa busca que nunca avança — ZERO fallback agora.
- Home (P03) ganhou os 4 estados de verdade na lista de categorias: `idle` (sem destino,
  `EmptyState` "Defina seu destino"), `loading` (`LoadingSkeleton`), `error` (`ErrorState` com retry
  chamando `refreshQuote`), `ready` vazio (`EmptyState` "Nenhuma opção disponível") e `ready` com itens
  (os cards, só das categorias que a cotação devolveu). Botão "Solicitar corrida" exige `categoryId`
  definido, não só `destination`.
- `mockTripReceipt.ts`: `buildMockReceipt` passou a receber `Money` direto (da `CategoryQuote.estimate.total`
  pedida), não mais um `categoryKey` reconstruído por regex a partir de um texto local — elimina uma conversão
  frágil que já não fazia sentido.
- **Preços mudaram de verdade pro usuário**: o preço mostrado agora é o do FIXTURE do mock (`vuumbora`
  R$ 18,90, `conforto` R$ 24,90), diferente do catálogo local antigo (R$ 23,90/R$ 29,90) — isso é intencional
  e esperado (antes os dois números eram desconectados; agora são a mesma fonte), não um bug.

Provado de novo no navegador (mesmo roteiro + um específico pra isto): Home SEM destino mostra o estado idle
e ZERO cards; com destino, aparecem só VuumBora e Conforto (nunca Motorista mulher/Entrega/Pet); selecionar
Conforto mostra um preço PRÓPRIO, diferente de VuumBora; o preço do card da Home, da tela de Confirmação e o
total do recibo (menos a taxa fixa de R$ 1,90) são consistentemente a MESMA cotação. NÃO testado ao vivo:
o estado `error` e o estado `ready` vazio (o mock atual não tem como produzir nenhum dos dois sem um hook de
desenvolvimento que não existe pra esta porta — só revisão de código).

Ver também [[feedback_quebrar_ciclo_import_por_callback]] e [[bug_numberoflines_texto_combinado_mais_longo]].

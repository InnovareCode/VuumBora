---
name: project_c9_passageiro_mock_http
description: M5 fatia C9 (02/12/2026) — passengerRideClient.ts ganhou modo mock/http por troca de módulo (espelho da identidade); rideSimulator.ts bifurcou; o gap geo↔ride que trava E2E real; o que foi provado.
metadata:
  type: project
---

Fatia C9 (`docs/plano-m5.md` linha C9): `apps/passenger/src/ride/passengerRideClient.ts` deixou de ser
só o mock e ganhou modo `mock`/`http` por TROCA DE MÓDULO, mesmo desenho de `../identity/identityClient.ts`
(F02/B4) — `src/ride/mode.ts` (contrato+stub), `mode.mock.ts`, `mode.http.ts`; `metro.config.js` ganhou um
2º par de constantes/funções (`RIDE_MODULE_SPECIFIER`/`resolveRideModeTarget`/`assertRideModeIsHttp`) ao
lado das de identidade, variável `VUUMBORA_RIDE` (mesma regra: ausente=mock em development,
preview/production sempre http, sem escape). **Só editei `apps/passenger/metro.config.js`** — o comentário
do arquivo diz "idêntico em passenger e driver, mexeu aqui mexa lá": o de `apps/driver` ainda não tem o par
de corrida (fica para quem pegar a C10).

**`passengerRide` virou union discriminada por `mode`:** `{mode:'mock', port, control, safetyPort}` ou
`{mode:'http', port, safetyPort, realtime}`. `control` só existe no mock — quem usa (`rideSimulator.ts`
no caminho mock, `dev/useDevResumeSeed.ts`, `dev/useDevRidePhaseOverride.ts`) estreita por
`passengerRide.mode !== 'mock' → return` ANTES de tocar em `.control` (TS não propaga narrowing de união
entre funções separadas — cada uma precisa da própria guarda; só fechamentos aninhados DEPOIS da guarda,
na MESMA função, herdam o estreitamento de um `const`). `safetyPort` em http é um stub local
(`safetyNotImplemented`, 503 `not_implemented_yet`) porque SOS (C12) não tem rota real ainda — mesmo
padrão do `notYetAvailable()` de `rate()`/`share()` em `ride-http-adapter.ts`.

**`rideSimulator.ts` bifurcou em `bootstrapMock` (inalterado) e `bootstrapHttp` (novo):** mock continua
agendando os passos (`scheduleStep`/`continueAfter`/`startTripProgressTicks`, `STEP_DELAY_MS=2600ms`);
http só chama `port.request({quoteId: input.quoteId, ...})` — o `quoteId` é da cotação ASSINADA (G6,
`FareQuote.quoteId`) que a P06 já confirmou, passado agora em `RideSimulationInput.quoteId` — **nunca** a
ponte antiga (`legacyQuoteIdFor`/`port.quote()`), que só a F08 (mock) ainda usa. Depois do `request`, quem
avança é o SERVIDOR; a tela só reage a `port.subscribe`. Criei `subscribeStatusFull` (espelho de
`subscribeStatus`, que o mock continua usando): ao entrar em qualquer subfase de motorista, busca
`port.status()` para resumo+código (nenhum dos dois vem no evento de tempo real); em `in_progress`, zera o
código; em `completed`, chama `onCompleted`. Usada por `bootstrapHttp` E por `resumeRideSubscription` —
nos DOIS modos agora (antes só tinha `onStatus`/`onFailed`; "fechar e abrir não pode perder a corrida"
também vale para motorista/código atribuídos DEPOIS da reabertura).

**Sem fabricar o que não existe (N23, mesmo espírito):** `pickupEtaMinutes`/`tripEtaMinutes`/
`tripProgressPercent` ficaram `number | undefined` em vez de sempre-número — `undefined` em http (sem
sinal real de ETA/posição nesta fatia; só mock preenche). `InProgressPanel` esconde a barra de progresso E
o `MockBadge` quando `tripProgressPercent` é `undefined` (os dois ligados ao MESMO dado, sem prop extra).

**Achado e corrigido: `MockBadge` de corrida era incondicional em 3 componentes** (`SearchingPanel`
"busca de motorista simulada", `AssignedDriverPanel` "corrida simulada") e em `confirmacao.tsx` (selo
sempre "tarifa de teste"/"corrida de demonstração", nunca nada) — mesmo em modo `http` com corrida
REAL, o selo mentiria. Corrigido com prop `simulated: boolean` (passada de `corrida.tsx` como
`passengerRide.mode === 'mock'`) e, em `confirmacao.tsx`, `selo = mode==='mock' ? 'corrida de
demonstração' : quote?.isTestFare ? 'tarifa de teste' : undefined` (sem badge nenhum em http com tarifa
real). **Mesmo padrão em `historico.tsx`/`historico-detalhe.tsx` ("histórico de exemplo"/"comprovante de
exemplo") ficou de fora — fora do escopo da C9 (não eram as 3 telas pedidas), mas é a MESMA causa raiz e
vai mentir em http.** Pendência para quem mexer nessas duas telas depois.

**Aviso de conexão (M5 §4.2):** `NetworkBanner` (`packages/ui`) ganhou prop opcional `forceVisible`
(default `false`, zero mudança nos ~30 call sites existentes). `apps/passenger/src/ride/
useRideConnectionWarning.ts` (novo) observa `passengerRide.realtime.onStateChange` e só acende DEPOIS que
o canal já esteve `open` pelo menos uma vez nesta sessão (evita falso positivo no handshake inicial) —
sempre `false` em modo mock. `corrida.tsx` passa isso pro `NetworkBanner` dos 3 estados AO VIVO (buscando/
atribuído/em andamento), não no de desfecho (`failed`/`cancelled`, sem assinatura ativa). Conectar/
desconectar o canal (`connection.connect()`/`close()`) mora em `SessionProvider.tsx` (liga ao
`signedIn`, desliga no resto) — nunca em `passengerRideClient.ts`, que só monta a conexão.

**Gancho de prova:** `window.__vuumboraRide` (`__DEV__ && web`, mesmo padrão de `__vuumboraIdentity`/
`__vuumboraGeo`) — em http, `.realtime.close()` simula queda do canal sem precisar derrubar a rede de
verdade.

**O GAP que trava E2E real contra uma API local (documentado, não resolvido — fora do meu escopo):**
`apps/passenger/src/geo/geoClient.ts` continua 100% mock (G3/G4 têm adaptador `http` pronto no pacote
desde a C5b, mas a FIAÇÃO do app nunca trocou — fatia separada, G6 registra isso como "não provado").
Em modo `VUUMBORA_RIDE=http`, a cotação ainda vem do mock (`quoteId` fabricado); `POST /v1/trips` real
recusaria esse `quoteId` (nunca foi assinado pelo servidor). **Provei isso de propósito** (ver
"Provado" abaixo): contra uma API inexistente (`localhost:19999`), o pedido falha por rede; contra uma
API real de verdade, falharia por `quote_expired`/`not_found` em vez de rede — o efeito na tela é O MESMO
(`failed` → "Cotar outra categoria", já tratado). Não toquei `geoClient.ts`: não era o arquivo central
pedido, e trocar a fiação de geo toca P03-P06 inteiras (fora do que consegui testar nesta fatia).

**Provado:**
- **Mock, fluxo inteiro** (Playwright/Chromium, 390×844, geolocation real da área): cadastro→login via
  `window.__vuumboraIdentity` → Home → Destino → Categoria → Confirmação (selo "corrida de demonstração")
  → `/corrida` (buscando→driver_assigned→in_progress, badges certos em cada painel) → `/concluida`
  (recibo R$ 21,06 consistente, avaliação 5★ + favoritar → "Avaliação enviada."). Screenshots em
  `scratchpad` da sessão (não versionados).
- **`failed` → "Cotar outra categoria"** (`?devPhase=failed`): mensagem certa, botão leva a `/categoria`.
- **Reabertura por `current()`** (`?devResume=1`): abre direto em `/corrida` com `driver_assigned`,
  motorista e selo — a `resumeRideSubscription` ampliada funcionou nos dois sentidos.
- **Cancelar durante a busca**: volta pra Home.
- **Fiação do modo http** (servidor de dev com `VUUMBORA_RIDE=http`, API inexistente): `passengerRide.mode
  === 'http'`, sem `control`, com `realtime`; login mock + ride http coexistem (são módulos
  independentes); confirmação SEM selo "demonstração" (mostra "tarifa de teste", correto — vem do mock de
  geo, que marca `isTestFare` em `__DEV__`); pedido falha por rede e degrada honestamente para `failed`.
- `npm run check` (raiz, todos os workspaces) exit 0; suíte do app (`10/10`) e do `@vuumbora/api-client`
  (`577/577`) e `@vuumbora/ui` (`140/140`) verdes.

**NÃO provado:** http mode contra uma API/Postgres local de verdade (outro agente mexia em `apps/api/src`
nesta mesma janela — não subi o servidor pra não colidir; o teste contra API inexistente acima prova a
FIAÇÃO, não o protocolo real) nem em aparelho nativo (só web). Firefox/WebKit fora do roteiro desta vez.

Relacionado: [[project_f08b_ride_mock_adapter]], [[project_g6_passageiro_geo_cotacao]],
[[project_p05_c5b_disponibilidade_eta]], [[feedback_mockbadge_honestidade_por_modo]].

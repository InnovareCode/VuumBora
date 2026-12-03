---
name: project_c10_driver_mock_http
description: M5 fatia C10 (03/12/2026) — driverRideClient.ts ganhou modo mock/http, mas em TEMPO DE EXECUÇÃO (não troca de módulo) porque metro.config.js ficou fora da zona; o bug real encontrado em apps/api que bloqueia arrived()/start()/complete() em http; fila de posição via expo-file-system; o que foi provado contra API local de verdade.
metadata:
  type: project
---

Fatia C10 (`docs/plano-m5.md` linha C10): `apps/driver/src/ride/driverRideClient.ts` ganhou modo
`mock`/`http`, espelhando o desenho do passageiro (C9, `passengerRideClient.ts`) — MAS com uma
divergência deliberada, registrada no próprio código (`src/ride/mode.ts`).

**Divergência: decisão de modo em tempo de EXECUÇÃO, não troca de módulo.** O passageiro decide o
modo pelo `metro.config.js` (resolver intercepta `./mode` e aponta pra `./mode.mock`/`./mode.http`
em tempo de build — tree-shaking de verdade). A delegação desta fatia veio com `apps/driver/
metro.config.js` EXPLICITAMENTE fora da zona ("sem eas.json, app.config.ts e metro.config.js").
Sem poder editar o resolver, `src/ride/mode.ts` ficou sendo quem decide em runtime: `!__DEV__`
(preview/production) sempre cai em `http` sem escape (MESMA garantia de segurança do
`assertRideModeIsHttp`, só sem o bônus de tree-shaking); em `__DEV__`, `EXPO_PUBLIC_DRIVER_RIDE_MODE=
http` força `http` local (variável `EXPO_PUBLIC_*`, única forma de chegar ao bundle sem o resolver —
documentado em `.env.example`). **Pendência real para quem tiver acesso a `metro.config.js`:**
espelhar o par `RIDE_MODULE_SPECIFIER`/`resolveRideModeTarget`/`rideModeFileExists`/
`assertRideModeIsHttp` que `apps/passenger/metro.config.js` já tem (procurar por "RIDE_MODE" nesse
arquivo) para `apps/driver/metro.config.js` — os arquivos `mode.ts`/`mode.mock.ts`/`mode.http.ts`
já estão prontos no formato certo e NÃO precisam mudar quando isso acontecer (o resolver passaria a
resolvê-los direto, ignorando a decisão em runtime de `mode.ts`).

**`startNewOfferCycle`/`expireCurrentOffer`/`forceOfferTakenForDev` ficaram MOCK-ONLY** (lançam ou
são no-op fora de mock): em http não existe "criar uma oferta" nem "expirar" do lado do app — é o
despacho real do servidor. `acceptCurrentOffer`/`declineCurrentOffer`/`subscribeCurrentOffer`
generalizaram para `getDriverOfferPort()` (funciona nos dois modos). Nova função
`refreshCurrentOfferFromServer()` (http) lê `offerPort.current()` — equivalente de LEITURA de
`startNewOfferCycle`, sem criar nada. `oferta.tsx` ganhou estado `offer: RideOffer | null` +
loading/empty (busca a oferta pendente ao montar, em http; sem ela, volta ao painel — nunca inventa
uma oferta pra preencher a UI). `ensureAssignedTrip`/`getCurrentTripId` também pararam de fabricar
`tripId`: em http, `getCurrentTripId()` LANÇA se chamado antes de uma atribuição real confirmada.

**`setDriverAvailability(true)` em http FALHA HONESTO** (`unavailable`/`no_real_position_yet`) em vez
de mandar um ponto fixo pro despacho real: GPS de verdade é F06 (serviço em primeiro plano), ainda
não existe neste app, e `expo-location` nem é dependência — adicionar agora exigiria editar
`app.config.ts` (permissões), também fora da zona. Mandar `MOCK_PICKUP.point` pro servidor REAL
mentiria sobre onde o motorista está (mesma classe de problema de N23, "nunca fabricar o que não
existe" — ver [[feedback_mockbadge_honestidade_por_modo]]). Desligar sempre funciona (R7).

**Fila de posição (`createLocationSender`, já existe no pacote desde C7) ligada em http**, mas sem
GPS real ainda chamando `enqueue()` — fica pronta (`start()`/`stop()` ligados a
`setDriverAvailability`) para quem ler o GPS (F06). Storage dedicado: `src/ride/
locationQueueStorage.ts` — **NÃO reaproveita o cofre de sessão** (`createDeviceSessionStorage`,
`expo-secure-store`): no Android o SecureStore tem teto de poucos KB por chave, e a fila (até 600
fixes serializados em JSON, ~60KB) passaria disso fácil. Usa `expo-file-system` (API nova,
`File`/`Paths`, já dependência do app) — ver [[bug_expo_file_system_nao_existe_no_web]] para o motivo
do fallback de memória no web.

**Achado BLOQUEANTE em `apps/api` (não corrigido — fora da minha zona, reportar a Vega):** ver
[[bug_offer_accept_nao_transiciona_driver_en_route]]. Sem esse fix, NENHUM motorista consegue chamar
`arrived()`/`start()`/`complete()` contra a API real, em nenhum app.

**Testes:** `apps/driver` não tinha suíte nenhuma (`test/` não existia) — criei `package.json`'s
`"test"` (mesmo comando de `apps/passenger`: `node --import tsx --test test/*.test.mjs`) e
`test/mode.test.mjs` (5 casos: a garantia de fail-closed de `!__DEV__` é a parte mais crítica de
segurança deste código, e é barata de testar puro, sem precisar de `react-native`/Expo).

**Provado contra Postgres+API locais de verdade** (não só o mock — receita em
[[postgres-local-existe-nao-empurre-pro-ci]], porta 5498, `AUTH_PEPPER`/`AUTH_JWT_SECRET` de teste,
sessão MINTADA direto via `refresh_token_families`+HMAC igual a `token-crypto.ts`, sem precisar de
bcrypt/SMTP): motorista aprovado + passageiro + corrida `searching_driver` + job `dispatch` real
(worker.ts como processo separado) → oferta de verdade no servidor → `offerPort.current()` (
`origin:"real"`) → `offerPort.accept()` (`origin:"real"`) → `auth.ok` real do socket com `serverTime`
→ desvio de relógio calculado (CUIDADO 1, confirmado funcionando contra o canal real). **NÃO
provado**: `arrived()`/`start()`/`complete()`/429 do PIN contra API real — bloqueado pelo bug acima
(`invalid_transition` em TODAS as tentativas, porque a corrida nunca saiu de `driver_assigned`). O
script de prova era `apps/driver/scratch-c10-smoke.mjs`, temporário, DELETADO ao final (nunca
commitado) — Postgres/API/worker locais também desligados e descartados.

Relacionado: [[project_c9_passageiro_mock_http]], [[feedback_mockbadge_honestidade_por_modo]],
[[bug_offer_accept_nao_transiciona_driver_en_route]], [[bug_expo_file_system_nao_existe_no_web]].

---
name: project-m5-c0-contrato-corrida
description: Fatia C0 do M5 (01/12/2026, 2 rodadas) — current() x3, I4, passenger_no_show, rate(), portas novas (preferências, favorito, SOS, RealtimeConnection), failureReason, N17/N18 — decisões não óbvias e os 4 ajustes que a Nova pediu na conferência
metadata:
  type: project
---

Entregue em 01/12/2026, sem commit (o Atlas commita). Fonte: `docs/plano-m5.md` §2/§3/§4/§7/§9/§12
(linha C0). Zona: `packages/api-client/**` e `packages/domain/**` — `apps/api` NÃO foi tocado.
Rodada 1 (base): `npm run check` verde, domain 97/97, api-client 488/488 (32 novos). Rodada 2
(conferência da Nova, veredito AJUSTAR): mais 15 testes, api-client 503/503 — nada da rodada 1 foi
desfeito, os 4 ajustes abaixo foram ADITIVOS/correções de design sobre o que já existia.

## Os 4 ajustes da conferência da Nova (rodada 2)

**1. Genérico do `RealtimeConnection` redesenhado — de "troca o tipo" para "acrescenta".** A rodada
1 tinha `RealtimeConnection<TEvent = RealtimeServerEvent>` (sem `extends`, porque `extends
RealtimeServerEvent` não compila com uma união SUPERSET — ver por quê abaixo) mas isso deixava o
genérico solto demais: dava pra instanciar com qualquer coisa e o `onEvent` "esquecer" `trip.status`.
Troquei para `RealtimeConnection<TExtra extends { readonly type: string } = never>`, com `onEvent`
entregando **sempre** `RealtimeServerEvent | TExtra` — a união de base nunca pode ser substituída,
só estendida. Efeito prático: os `as TEvent`/`as` no `realtime-mock.ts` SOMEM (o evento concreto já É
membro da união por construção, sem cast). `DriverRealtimeConnection = RealtimeConnection<OfferEvent
| DriverAvailabilityEvent>` (criei `DriverAvailabilityEvent` como interface nomeada, antes era um
literal inline). `control.emit` do mock agora só aceita `TExtra` (os eventos de base o próprio
`connect()`/`subscribeTrip` já emitem sozinhos — nunca de fora). Lição: toda vez que um genérico for
"o que esse perfil ACRESCENTA" (não "o que ele É"), a forma é `TExtra extends Base = never` +
`Base | TExtra` no retorno — nunca `T extends Base` quando o perfil especial tem MAIS campos que a
base (isso dá union superset, que não é subtipo).

**2. I4 — um passageiro tem no máximo uma corrida NÃO terminal.** Faltava inteiramente na rodada 1
(o motivo `active_trip_exists` já existia em `result.ts` desde a F08, nunca era produzido). Adicionei
no TOPO do corpo de `request()` (antes da cotação, dentro do bloco já protegido pela idempotência):
se `currentTripId` aponta pra uma corrida ainda NÃO terminal, `409 active_trip_exists`. Isso é o que
torna o `current()` por ponteiro (rodada 1) correto de verdade — sem I4, dois `request()` sucessivos
criavam duas correntes "atuais" e `current()` mentiria sobre qual é a de verdade.
**Quebrou 3 testes PRÉ-EXISTENTES** (de antes desta fatia, em `passenger-ride-mock.test.ts`) que
criavam 2-3 corridas em sequência no MESMO mock sem terminar a anterior — tive que inserir
`control.cancel`/já havia cancelamento entre elas; ajustei a ORDEM das operações nesses testes
(cancelar/concluir a corrida N antes de pedir a N+1), sem mudar o que cada teste prova. Isso é o
padrão a repetir: qualquer teste futuro que precise de MÚLTIPLAS corridas no mesmo mock de
passageiro agora PRECISA terminar cada uma antes de pedir a próxima.

**3. `passenger_no_show` com janela de 5 min (M5 §7).** `PASSENGER_NO_SHOW_WAIT_SECONDS` já existia
em `domain/ride-thresholds.ts`, só não estava plugado. Precisei de 3 peças: (a) `TripInfo.arrivedAtMs`
no driver mock-adapter, gravado por um HOOK novo em `doTransition` (`onTransition?: (tripId) => void`,
roda ANTES do `setStatus`, só na transição real — não em cache hit) chamado só por `arrived()`; (b)
`DriverTripSnapshot.arrivedAt?: string` (ISO), produzido em `buildSnapshot` sempre que
`info.arrivedAtMs` existe (fica no snapshot mesmo depois, em `in_progress`/terminal — é só um
registro de instante, não aparece/desaparece com a fase); (c) a guarda em `cancel()`: se
`reason==='passenger_no_show'` e ainda não passou a janela desde `arrivedAtMs`, `400 validation`
(`fields.reason: 'too_early'`) — ANTES da idempotência (mesmo padrão do `pickupCode` em `start`: não
conta como tentativa, a mesma chave segue valendo depois que o prazo passar — testei isso
explicitamente, "a mesma chave repetida depois da janela não fica presa no too_early de antes").

**4. `PassengerRidePort.rate()`.** Nova porta: `{stars: 1..5, favorite?}`, só em `completed`, uma vez
(`ratedTrips: Set<TripId>`), até `RATING_WINDOW_DAYS` (= 7, NOVA constante em
`domain/ride-thresholds.ts`, mesmo padrão de `PASSENGER_NO_SHOW_WAIT_SECONDS`). Ordem: `400
validation` (`fields.stars`, ANTES da idempotência) → `404` (`store.get` não existe) → `409
not_completed` (existe mas `record.status !== 'completed'` — cobre ativa E cancelada/falha, não só
"não existe") → `409 already_rated` → `409 rating_window_closed` (olha `historyEntries.find(tripId)`
pra pegar `endedAt`). `favorite: true` seta `favoriteDriver` DIRETO (não chama `favoritePort.set`) —
já se sabe que a corrida terminou `completed` com aquele motorista, checagem duplicada seria
redundante.

## N18 (domínio, rodada 1 — sem mudança na rodada 2)

`TRIP_TRANSITIONS.in_progress` ganhou `'cancelled'`; `CANCELLABLE_FROM.admin`/`.system` ganharam
`'in_progress'`. Passageiro/motorista continuam sem essa saída. **Provado por mutação** (revertido,
teste falhou, restaurado). Rota admin (`POST /v1/admin/trips/:id/cancel`) não existe — é outra fatia.

## Decisões que seguem como na rodada 1 (não tocadas pela Nova)

**`paymentMethodId` continua `string`**, não `'test'` literal — decisão ACEITA pela Nova
(confirmado: não fere invariante, N17 já é a variável de ambiente). Fica registrado que **o C4**
(servidor) recusa com `400 validation` o que não for `'test'`, e troca o `'pix'` de
`useRideRequestStore.ts` + liga a opção estrita do mock na suíte do C7 — NÃO é trabalho desta fatia.

**`FavoriteDriverPort` reaproveita `historyEntries`** (não um registro novo de "corridas
concluídas"). **`SafetyPort`** é um módulo só (`trip/safety-mock.ts`) com `canAlert` injetado (A3 no
motorista). **`failureReason`** mora na `TripStore`, fora de `get()`/`snapshot()`, só
`buildSnapshot` do passageiro o lê quando `status==='failed'`.

## O que ainda NÃO entrou (fora do pedido do Atlas para esta fatia)

Rotas admin de corrida/categorias, link compartilhado (C12) — ficam para C11/C12/C15.

## Como testar de novo / reproduzir

`npm run check` (raiz, cobre typecheck+boundaries de TODOS os workspaces) + `npm test -w
@vuumbora/domain` (97/97) + `npm test -w @vuumbora/api-client` (503/503, sem Postgres — pacote é só
mock/tipos). Toda correção nova desta fatia foi provada por mutação (quebrar de propósito, ver o
teste falhar, restaurar) — não só teste unitário cego.

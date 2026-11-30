---
name: project-pp12-acrescimos-contrato
description: Acréscimos aditivos de PP-12 em packages/api-client e packages/domain (modelo/cor/nota do motorista, faixa de distância/duração na oferta, histórico dos dois perfis, deleteAccount) — decisões de tipo e os 4 ajustes (P1-P4) que a conferência da Nova pediu depois
metadata:
  type: project
---

Trabalho de 22/11/2026 (decisão do Atlas, ficha PP-12, `docs/fichas-de-tela/README.md`). Tudo aditivo,
`packages/api-client` e `packages/domain`, typecheck/testes dos dois pacotes + apps/passenger + apps/driver
+ check:boundaries verdes. Não toquei em `apps/*`.

**1. `TripDriverSummary` (passenger/types.ts) ganhou `vehicleModel?`, `vehicleColor?`, `rating?` — todos
OPCIONAIS.** Não dava para tornar obrigatórios: `apps/passenger/src/sim/rideSimulator.ts` constrói o
objeto só com `{driverId, firstName, plate}` e está fora da minha zona. Decisão: opcional no TIPO (o
servidor real sempre envia), documentado que ausência = "dado indisponível". Ver [[vuumbora-apps-tela-pronta-e-desenho]].

**2. `RideOffer.tripDistanceM`/`tripDurationS` (domain/driver) são `NumericRange` (`{min,max}`), não
número.** **Chamado `NumericRange`, NÃO `Range`** (renomeado depois da conferência da Nova: `Range` é um
tipo global do DOM — um arquivo que compila com a lib DOM, como o painel admin, e esquece o `import`
pegaria o do navegador calado, sem erro de compilação). Mora em `domain/src/index.ts` (raiz, não em
geo.ts, pra evitar import circular — geo.ts importa de `./index`). Calculado por
`toTripRange(distanceM, durationS)` em `domain/src/geo.ts` (passos de 1km/5min, floor). Mock do motorista
(`driver/mock-adapter.ts`) aceita `OfferInput.tripDistanceM/tripDurationS` opcionais (exatos, padrão
5200m/900s) e devolve a faixa já calculada.

**3. Histórico (porta nova dos dois lados) — `TripHistoryPage<T>` mora em `trip/types.ts` (raiz do
api-client), não em `/passenger` nem `/driver`: é o mesmo formato de página (cursor) pros dois perfis.**
- Passageiro: `PassengerRidePort.history({cursor?,limit?,from?,to?})` filtra por `requestedAt`, devolve
  `origin`/`destination` EXATOS (é a viagem dele).
- Motorista: `DriverTripHistoryPort.history(...)` (porta NOVA, `historyPort` em `MockDriverRide`) filtra
  por `endedAt`, devolve `pickup`/`destination` como `ApproximatePlace` (reaproveita `toApproximatePlace` —
  PP-14, só bairro, nunca endereço exato mesmo tempo depois).
- **Padrão de implementação**: cada mock mantém `historyDrafts: Map<TripId, {...}>` criado no momento que
  "começa a contar" (passageiro: no `request()`; motorista: no `accept()`) + `watchForHistory(tripId)` que
  assina a `TripStore` e só materializa a entrada quando o evento é de um status TERMINAL (`TRIP_TRANSITIONS[status].length===0`,
  de `@vuumbora/domain`). Isso evita contar como "histórico" um motorista que cancela e volta pra busca
  (`driver_en_route`→`searching_driver`, não terminal) — só conta quando a corrida de fato acaba
  (`completed`/`cancelled`), inclusive quando é o PASSAGEIRO quem cancela com o motorista ainda atribuído
  (R1, já documentado em `conferencia-f08-nova.md`).
- Paginação: nunca devolver tudo — `limit` padrão 20, teto 50 (clamped, não lança). `from`>`to` ou data
  inválida = `validation()` do `trip/result.ts`.

**4. `IdentityApi.deleteAccount` não existia no api-client (gap conhecido, Q10 de
`docs/veredito-iris-s1-passada-8.md`) — implementado nos 3 lugares (types/http-adapter/mock-adapter) +
`IdentityClient.deleteAccount` (encerra sessão local com `endLocal('user')` após sucesso, igual
`logoutAll`).** Mock: `MockAccount.deleted: boolean`, `findByIdentifier` ignora contas `deleted` (libera
e-mail pro recadastro, nunca revela que existiu).

**Achado de contrato (não é bug, é como a API real já é): `401 wrong_password` tem o MESMO `kind:
'unauthorized'` de "token de acesso inválido".** `SessionManager.run()` trata TODO 401 como "renova e
repete uma vez" — então uma senha errada na exclusão de conta gasta um `/refresh` extra antes de devolver
o erro certo (sem efeito prático: a sessão segue a mesma, e o servidor real responderia `wrong_password` de
novo na repetição, já que ele tem espera progressiva PRÓPRIA pra isso, ver `docs/contrato-identidade-apps.md`
§ delete-account). Vale a pena o Órion olhar se compensa dar um `kind` próprio a isso um dia — hoje funciona,
só não é grátis (bcrypt a mais no servidor a cada senha errada na exclusão).

**Atualização de 22/11/2026 — conferência da Nova (veredito AJUSTES) pediu 4 correções, todas feitas:**

- **P1 (bug real): o histórico do motorista registrava a corrida de OUTRO motorista.** Causa raiz: o
  `watchForHistory` de CADA mock (um por `driverId`) assina a `TripStore` COMPARTILHADA no `accept()` e só
  se desliga (`stop()`) quando vê um status TERMINAL — mas um motorista que devolve a corrida
  (`driver_en_route`→`searching_driver`, não terminal) nunca via isso, então seu watcher ficava vivo até
  OUTRO motorista aceitar e concluir a MESMA corrida depois dele. Quando o evento `completed` chegava, o
  watcher do motorista A (que já tinha sido substituído) ainda tinha o `historyDrafts`/`tripInfoById` DELE
  próprios (de quando ele aceitou) e gravava uma entrada fantasma. **Correção:** no momento do evento
  terminal, checar `store.get(tripId)?.assignedDriverId === driverId` antes de gravar — só grava se ESTE
  motorista é quem está atribuído no estado FINAL (mesma regra do R1 da F08). `historyDrafts.delete` e
  `stop()` continuam acontecendo SEMPRE (gravando ou não) — é isso que evita duplicata se o MESMO motorista
  aceitar o mesmo `tripId` duas vezes (watcher antigo encontra o rascunho já apagado pelo novo e não grava
  de novo).
- **P2: dinheiro em corrida cancelada/que falhou.** `fare`/`cancellationFee` (passageiro) e `payout`
  (motorista) viraram OPCIONAIS nos tipos; o mock só preenche `fare`/`payout` quando `event.status ===
  'completed'`. `cancellationFee` nunca é preenchido (decisão 15/M6 em aberto) — existe só pra documentar
  o campo.
- **P3: tirado `passenger?: {firstName}` de `DriverTripHistoryEntry`** — a M12 não usa, e é dado pessoal
  de outra pessoa guardado sem necessidade (PP-14). `DriverTripSnapshot.passenger` (durante a corrida, não
  no histórico) não foi tocado.
- **P4: `wrong_password` da exclusão de conta virou 403, não 401** — decisão do Atlas. Mudou em 4 lugares:
  `apps/api/src/routes/auth-route.ts` (`fail(reply, 403, ...)`), `docs/contrato-identidade-apps.md`,
  `packages/api-client/src/identity/mock-adapter.ts` (`reject(403, ...)`) e os testes dos dois lados
  (`apps/api/test/identity-account-delete.test.ts` e `packages/api-client/test/identity-{mock,http}.test.ts`).
  Causa raiz do porquê isso importava: 401 tem o MESMO `kind` de "token inválido" no `SessionManager`, que
  renova e repete a chamada sozinho — a senha errada era conferida duas vezes, e a repetição caía na espera
  progressiva do servidor, virando `429` em vez de "senha incorreta". **A rota ainda não estava em
  produção** (publicação do S1 pendente) — por isso trocar o status agora não quebrou ningém.

**Como testei a API de ponta a ponta sem tocar `apps/api/.env`:** subi um cluster Postgres descartável NUM
PORT da faixa reservada (5490-5499; usei 5491) com `initdb -A trust -U postgres -E UTF8 -D <dir>` +
`pg_ctl -D <dir> -o "-p 5491" -l <log> start` (sem `-w`, senão o shell trava) + `createdb -p 5491 -U
postgres vuumbora_pp12_test` (nome TEM que terminar em `_test`, `setup.ts` recusa senão). Depois,
`DATABASE_URL="postgres://postgres@localhost:5491/vuumbora_pp12_test" NODE_ENV=test npm test -w
@vuumbora/api` — `dotenv/config` NÃO sobrescreve uma env var já setada no shell, então isso vale mesmo com
`.env` presente. 494 testes, 0 falhas. Parei o cluster (`pg_ctl ... stop -m fast`) ao terminar; o
datadir ficou no scratchpad da sessão (efêmero).

Ver [[feedback_testes_e_edicao_armadilhas_s1]] para os vícios de teste/edição gerais do projeto.

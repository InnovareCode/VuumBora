---
name: project-c9-p07-p10-qa
description: QA da fatia C9 (P07-P10 do passageiro) — f51c125 REPROVADO, d571805 APROVADO (fix revalidado clicando de verdade + teste de regressao provado por mutacao)
metadata:
  type: project
---

**Revalidação em d571805 (mesmo dia) — APROVADO.** A Lyra corrigiu os dois achados:
1. `case 'failed'` agora chama `passengerRide.control.fail(tripId, 'no_driver_found')` (não o
   `control.advance(tripId,'failed')` que eu tinha testado na mão) — escolha MELHOR que a minha:
   `control.fail` é a função dedicada (mesmo papel do `search_timeout`), grava `failureReason` no
   registro ANTES do `setStatus`, com a mesma validação de domínio. Revalidei clicando o fluxo
   INTEIRO (`?devPhase=failed` → "Cotar outra categoria" → categoria → confirmar → pedir): sem
   409, tripId novo (`mock-6` ≠ `mock-3`), e confirmei que o trip antigo já estava
   `{status:'failed', failureReason:'no_driver_found'}` no mock ANTES do clique.
2. `case 'completed'` agora chama `control.setDriverSummary()` dentro do loop — revalidei: mesmo
   via `?devPhase=completed` direto, `favoritePort.get()` agora devolve o motorista certo.
3. Guarda extraída para `src/store/resumeGuard.ts` (`canResumeActiveTrip`) + 3 testes em
   `test/resumeGuard.test.mjs`. Rodei a suíte (10/10) e MUTEI eu mesma (`return true` na guarda) —
   2 dos 3 testes falham de verdade, confirmando o que ela alegou. Revalidei a corrida de
   microtask (tentei quebrar de novo com a guarda nova) e o caminho feliz/recusa fora de draft:
   os três continuam se sustentando depois do refactor.
Favoritar/avaliação pelo fluxo 100% real (sem devPhase) e "Ligar 190" eram independentes dessas
mudanças — revalidei só o favoritar (continua ok) e não repeti o 190 (nada tocou
`EmergencyCallRow`).

---

Validei commit `f51c125` (zona `apps/passenger`), os 4 pontos que a Lyra deixou sem clicar.

**1) N15 "Cotar outra categoria" — REPROVADO.** A lógica em si (`handleRetry`/`cancelSearch` em
`corrida.tsx`/`useRideRequestStore.ts`) está certa — provei isolando com um patch temporário.
Mas o ÚNICO jeito de alcançar P07 em `failed` com um `tripId` real hoje é `?devPhase=failed`
(`useDevRidePhaseOverride.ts`), e esse atalho (tocado neste MESMO commit) nunca chama
`passengerRide.control.advance(tripId, 'failed')` — o `case 'completed'` bem acima, no mesmo
arquivo, FOI corrigido para fazer isso (`for (const to of path) control.advance(...)`), mas o
`case 'failed'` não. Resultado: o mock fica preso em `searching_driver` (não-terminal) enquanto a
store mostra `failed` local. Clicando "Cotar outra categoria" → categoria → confirmar, o pedido
NOVO devolve `409 active_trip_exists` (capturei via `console.warn` real) e a tela cai de novo em
`failed` — "pedido novo" nunca completa. Validei a hipótese aplicando a correção de uma linha
(espelhando o `case 'completed'`) e reexecutando: tripId novo (`mock-6`), fase `searching_driver`,
funcionou. Revertido antes de entregar — correção é de quem tem autoridade pra isso (Lyra/Atlas),
não minha. **Como hoje não existe `search_timeout` real (fora desta fatia), nenhum usuário real
alcança essa situação fora do atalho de dev** — mas é exatamente o mecanismo de captura/demo
oficial desta tela, e vai morder de verdade quando `search_timeout` existir, porque
`cancelActiveRide()` depende de uma variável `activeTripId` PRÓPRIA do simulador (não do `tripId`
da store) que `stopRideSimulation()` zera de forma dissociada do que a store mostra.

**2) Favoritar na P10 — aprovado, com achado secundário (mesma família de bug do item 1).**
Via `?devPhase=completed` direto, `favoritePort.get()` voltava `null` mesmo com toast de sucesso —
outro buraco do MESMO harness: o atalho avança via `control.advance()` mas nunca chama
`control.setDriverSummary()`, então o `rate({favorite:true})` real não acha `entry.driver` no
histórico pra favoritar. Testei de novo com o fluxo 100% real (sem NENHUM `devPhase`: `setRoute`+
`requestRide` reais, esperando os timers de produção ~20s até `completed`) — `favoritePort.get()`
devolveu `{driverId, firstName}` corretos depois do toggle+enviar. A funcionalidade está correta;
só o atalho de captura mente.

**3) "Ligar 190" — aprovado, provado com CDP real.** `tel:190` no RN Web vira
`window.location`, não `window.open` — provei com `Page.frameRequestedNavigation` (CDP) +
monkeypatch de `safetyPort.raiseAlert` pra cronometrar. Timestamps: `raiseAlert` chamado e já
resolvido no mesmo milissegundo; a navegação `tel:` real aconteceu 1 ms depois — confirma que o
alerta não espera o discador (e vice-versa), e usou o `tripId` certo da corrida ativa.

**4) `resumeActiveTrip` — aprovado, tentei quebrar e não consegui.** (a) Com `phase !== 'draft'`
(corrida local real rodando), recusa (`false`) sem tocar em nada. (b) Corrida de microtask de
verdade: disparei `resumeActiveTrip()` com `phase: 'draft'` e, no MESMO tick antes do
`port.current()` resolver, forcei a store para outra fase/tripId local — a 2ª guarda (depois do
`await`) pegou a mudança e devolveu `false`, preservando o estado local que tinha mudado nesse
meio-tempo. Caminho feliz (resume de verdade) também confirmado: reconstrói `phase`/`tripId`/
`assignedDriver` certos a partir do snapshot do servidor.

**Pendência original:** `apps/passenger/test/` só tinha `quoteSelection.test.mjs` — ZERO teste de
regressão pra `resumeActiveTrip` ou `submitRating`, como a própria Lyra avisou. **Fechada em
d571805 pra `resumeActiveTrip`** (guarda extraída + 3 testes, mutação provada por mim). `submitRating`
continua sem teste de regressão — pendência menor, não bloqueante (comportamento provado ao vivo
duas vezes, mas sem rede de segurança pro futuro).

Ver [[feedback-harness-c9-devphase-e-navegacao-spa]].

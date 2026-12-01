---
name: project-c9-p07-p10-qa
description: QA da fatia C9 (P07-P10 do passageiro, commit f51c125) — REPROVADO por bug real no atalho ?devPhase=failed; favoritar/190/resumeActiveTrip comprovados de ponta a ponta
metadata:
  type: project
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

**Pendência registrada:** `apps/passenger/test/` só tem `quoteSelection.test.mjs` — ZERO teste de
regressão pra `resumeActiveTrip` ou `submitRating`, como a própria Lyra avisou. Nenhum dos dois
tem cobertura permanente ainda.

Ver [[feedback-harness-c9-devphase-e-navegacao-spa]].

---
name: project_c9c_comprovante_receipt_endpoint
description: M5 fatia C9c (02/12/2026) — historico-detalhe.tsx trocou o cache em memória da C9b por `passengerRide.port.receipt(tripId)` de verdade (`GET /v1/trips/:id/receipt`, que a Vega/Cronos abriram); novo hook `useTripReceipt`; `?devSeed=1` para a captura de tela sem passar pela lista; como medi os 3 estados.
metadata:
  type: project
---

Fechei a lacuna que a C9b tinha deixado registrada ([[bug_cache_sem_endpoint_unico]], que acabou
não virando arquivo próprio — o achado ficou descrito direto em
[[project_c9_passageiro_mock_http]]/[[feedback_mockbadge_honestidade_por_modo]]): `GET /v1/trips/:id/receipt`
chegou ao servidor (Vega/Cronos) devolvendo o MESMO formato de um item de `history()`
(`PassengerTripHistoryEntry`), e os dois adaptadores (`mock-adapter.ts`, `ride-http-adapter.ts`) já tinham
`receipt(tripId)` pronto no contrato (`receiptConflict('not_completed')`) — meu trabalho foi só o consumo.

**Decisão sobre o cache (`tripHistoryCache.ts`): removido, não virou otimização.** `apps/passenger/app/(app)/
historico-detalhe.tsx` agora chama `passengerRide.port.receipt(id)` SEMPRE, nunca olha o que `/historico` já
trouxe. Motivo: a ENTRY devolvida por `receipt()` é byte a byte a mesma que viria da lista (mesmo mapeamento
`toPassengerHistoryEntry` do servidor) — cachear só pouparia uma chamada de rede ao vir da lista, ao custo de
manter dois caminhos (cache-hit vs. fetch) e uma fonte de verdade a mais para errar. Fonte única > economia de
1 request.

**`useTripReceipt` (`src/ride/useTripReceipt.ts`):** mesmo padrão de `useTripHistory` (status loading/ready/error
+ retry), mas com DOIS recusos próprios em telas separadas (nunca um ErrorState genérico):
- `error.kind === 'not_found'` → `NotFoundState` ("Viagem não encontrada" — 404 cobre corrida inexistente OU de
  outro passageiro, de propósito, nunca distinguido na tela).
- `error.kind === 'conflict' && error.reason === 'not_completed'` → `NotCompletedState` ("ainda está em
  andamento").
- Qualquer outro (`network`, `unavailable`...) → `ErrorState` padrão com retry.
`fromMock` vem de `result.origin === 'mock'` (não dos campos), mesma regra do
[[feedback_mockbadge_honestidade_por_modo]].

**`?devSeed=1` (`src/dev/useDevHistorySeed.ts`) — por que existe:** o histórico do mock começa VAZIO
(`historico.tsx`, "só enche com corridas feitas NESTA sessão"), então um `id` fixo na URL de captura
(`tools/qualidade-tela`, P11b) não existe mais depois da C9c. O hook roda o MESMO caminho de
`useDevResumeSeed.ts`/`useDevRidePhaseOverride.ts` (quote→request→`control.advance` até `completed`,
`setDriverSummary` em `driver_assigned`) e devolve o `tripId` gerado; a tela usa esse id para chamar
`receipt()` como chamaria para qualquer id real — não é um atalho que pule a rota, só fabrica o INSUMO
(a corrida) que faltava. `screens.config.mjs` (P11b) trocou `rota: '/historico-detalhe?id=trip-1'` por
`?devSeed=1`.

**Provado (Playwright/Chromium 390×844, reaproveitando `tools/qualidade-tela/lib/{browsers,dev-server,
abrir-tela}.mjs` direto por import — não precisei escrever bootstrap de sessão do zero, `abrirTela` já faz
`garantirSessaoEDestino`). Isolei porta (`QUALIDADE_TELA_PORTA_PASSAGEIRO=8291`) pra não brigar com outra
sessão rodando a ferramenta ([[bug_qualidade_tela_saida_compartilhada_entre_agentes]] — mesma cautela, mesmo
sem tocar `.saida/`):**
- **Caminho feliz** (`?devSeed=1`): comprovante completo (valor, status "Concluída", origem, destino,
  motorista+veículo, distância/duração, `MockBadge` "comprovante de exemplo", linha de Ajuda) — SEM ter
  passado por `/historico` nesta sessão.
- **404 `not_found`** (id inventado, nunca existiu): "Viagem não encontrada" / "Essa viagem não existe ou não
  pertence à sua conta." / "Voltar ao histórico".
- **409 `not_completed`** (corrida real criada na hora, parada em `searching_driver`): "Esta corrida ainda está
  em andamento" / "O comprovante fica disponível quando a corrida terminar." / "Voltar ao histórico".
- `tsc --noEmit` dos 9 workspaces limpo; `npm run check` (raiz) verde; suíte do app (`10/10`) verde.

**NÃO provado:** modo `http` contra API real (o endpoint é novo nesta mesma janela de trabalho, não subi
Postgres pra não colidir com quem mexia em `apps/api/src`); estado "sem-rede" desta tela (ela nunca teve
`NetworkBanner` — nem antes da C9b/C9c — e o mock não usa `fetch`, então cortar a rede do browser não muda
nada aqui; pré-existente, fora do que esta fatia pediu).

Relacionado: [[project_c9_passageiro_mock_http]], [[feedback_mockbadge_honestidade_por_modo]],
[[feedback_qualidade_tela_saida_compartilhada_entre_agentes]], [[feedback_bootstrap_sessao_mock_qualidade_tela]].

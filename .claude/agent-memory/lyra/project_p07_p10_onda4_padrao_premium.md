---
name: project_p07_p10_onda4_padrao_premium
description: Onda 4 do passageiro (P07-P10) — rota única /corrida (PP-10), devPhase para capturar estados que o simulador não produz, decisões de escopo e pendências reais.
metadata:
  type: project
---

P07 (buscando), P08 (motorista a caminho/chegou) e P09 (em andamento) viraram UMA rota,
`apps/passenger/app/(app)/corrida.tsx`, com estados por `phase` da store — PP-10, decidida
pelo Atlas em 22/11/2026. As 3 rotas antigas (`buscando.tsx`, `a-caminho.tsx`,
`em-andamento.tsx`, que se redirecionavam entre si) foram DELETADAS, não mantidas como
redirect. P10 (`concluida.tsx`) continua rota própria (ficha: "a P10 fica à parte").

**Componentes novos:** `src/components/ride/{RideMapLayout,RideVehicleMarker,SearchingPanel,
AssignedDriverPanel,InProgressPanel}.tsx` — painéis pequenos por estado, `RideMapLayout`
(mapa+sheet) reaproveitado pelas 3 fases ativas. `SafetyActionsRow.tsx` foi APAGADO (não só
esvaziado): a ficha pede que um botão de contato/SOS sem ação real NÃO EXISTA (G-19) até a
decisão 11/PP-11 — Ligar, Mensagem e Segurança saíram inteiros de P08 e P09.

**`?devPhase=` (`src/dev/useDevRidePhaseOverride.ts`):** o simulador real
(`rideSimulator.ts`) nunca produz `failed`, `cancelled` nem a volta "motorista cancelou,
procurando outro" — pedido explícito da própria ficha P07 §14. O hook roda o fluxo REAL
(`setDestination` → cotação → `requestRide`) até `searching_driver`, congela o simulador
(`stopRideSimulation`) e só então aplica a fase pedida — assim a P07 ainda mostra categoria/
preço de verdade, não fabricados. `concluida.tsx` reaproveita o MESMO hook
(`?devPhase=completed`) e tem um `?devRated=1` próprio (local, não ride-phase) pro estado
"avaliada". Valores aceitos: `searching_driver, driver_assigned, driver_en_route,
driver_arrived, in_progress, completed, failed, cancelled, driver_cancelled` (sintético).

**Decisões de escopo deliberadas (perguntar ao Atlas antes de desfazer):**
- `RideMapLayout` NÃO foi fundido com o `RouteMapBanner` da P05/P06 — essas telas já
  estavam em produção quando esta fatia foi escrita; fundir tocaria telas aprovadas fora do
  pedido. Fica registrado como pedido de componente pra quem revisitar (ficha P07 §12).
- Sem faixa de distância/pagamento em P08 (PP-12: o contrato não tem distância até o
  embarque) — nunca fabricada.
- P10: comprovante NÃO repete as linhas fabricadas ("Tarifa por distância/tempo", "Taxa de
  serviço", D-38) — só total + forma de pagamento, atrás de um `ListRow` "Ver comprovante"
  que expande INLINE (não navega para o Histórico: não existe link real entre a corrida ao
  vivo e o `mockTripHistory.ts`, que são fontes de dados separadas).
- `TripProgressBar` virou um TRAÇO de 6pt sem texto (E3/E5) — a hora de chegada e os minutos
  já são o N2 da tela, acima dele; mostrar os dois é repetição.

**Pendências reais (não implementadas, fora do mock atual):** "carregando" ao reabrir o app
com corrida ativa (precisa persistir/reidratar o trip, não existe hoje); taxa de
cancelamento (decisão 15 + contrato só devolve depois de cancelar); "posição atrasada"
(não há posição real nenhuma, não só atrasada); "erro ao cancelar" 409 (o mock sempre aceita
o cancelamento, store ignora o resultado por desenho); P14-style limite de caracteres do
comentário da avaliação (usei 500 por julgamento, sem confirmação do Vega).

Ver também [[feedback_sonda_ativacao_links_vs_router_replace]] (achado do portão, não bug
real) e [[bug_qualidade_tela_saida_compartilhada_entre_agentes]].

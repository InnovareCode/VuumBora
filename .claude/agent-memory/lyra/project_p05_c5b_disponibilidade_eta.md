---
name: project_p05_c5b_disponibilidade_eta
description: P05 (categoria.tsx) passou a mostrar disponibilidade/faixa de ETA (CategoryQuote.availability/pickupEtaRangeS, C5b) — regra de exibição, função pura, e como forçar os 4 estados no mock para prova (?devEta=).
metadata:
  type: project
---

Decisão M5-8 do dono: a tela PRECISA mostrar `availability`/`pickupEtaRangeS` que o servidor (M5 C5b) já
calcula — ter o dado no contrato sem exibir não fecha a decisão.

**Regra de exibição, uma função pura só** (`categoryEtaLabel`, `apps/passenger/src/utils/rideQuoteFormatting.ts`):
- `availability === 'unknown'` → `undefined` (some por completo, sem placeholder).
- `availability === 'none'` → `'sem motorista estimado agora'` (tom NEUTRO — não bloqueia o pedido e não
  pode soar como erro/proibição, por isso NUNCA a cor de aviso/perigo nesta linha).
- Tem `pickupEtaRangeS` → `'chega em {min} a {max} min'` (faixa, nunca minuto exato — nem quando os dois
  limites arredondam pro mesmo valor).
- Disponibilidade conhecida (`high`/`low`) mas SEM faixa (categoria de nicho por privacidade, ex. motorista
  mulher) → `undefined`, o MESMO resultado visual do `'unknown'`, de propósito: não há número honesto pra
  mostrar, então a linha some igual, sem distinguir os dois motivos. Trata como caso normal, não como bug.

Renderizado em `RideCategoryCard` (`etaLabel` prop), ícone `Clock` + texto, SEMPRE em
`theme.role.textSecondary` (nunca `warning`/`danger`) pra não dar peso de alarme a nenhum estado.
`numberOfLines={2}` — ver [[bug_numberoflines_texto_combinado_mais_longo]] (2º caso, achado aqui: "sem
motorista estimado agora" cortava com `numberOfLines={1}` a partir de 320pt).

**Prova dos 4 estados sem mexer em `packages/api-client` nem `apps/api`:** o mock de baixo nível
(`FareQuotePort` em `geo-mock-adapter.ts`) sempre devolve `unknown`/`null` (não simula despacho). Dev-only
override em `apps/passenger/src/geo/geoClient.ts` (`devSetEtaScenario`/`DEV_ETA_SCENARIOS`), acionado por
`?devEta=alta|baixa|nenhuma` (lido em `useDevGeoParams`, `src/dev/devGeo.ts`) — reescreve SÓ a resposta do
mock dentro do app, nunca o contrato. Sem o parâmetro, o estado é `'unknown'` (o 4º estado, de graça).
Bônus: o override força a 2ª categoria da lista (`index === 1`) a ficar com a MESMA disponibilidade mas
`pickupEtaRangeS: null` — é o jeito de provar o caso "categoria de nicho" no mesmo print, sem precisar
habilitar `motorista_mulher` (desligada por padrão no mock).

Telas registradas em `tools/qualidade-tela/screens.config.mjs`: `P05-eta-alta`, `P05-eta-baixa`,
`P05-eta-nenhuma` (+ `P05` já existente cobre o `unknown`).

**Medi overlap com o rodapé fixo (320/390px) e é PRÉ-EXISTENTE, não regressão:** no estado `unknown`
(antes desta mudança) o `payment-row`/`MapboxAttribution` já nascem atrás do `footer` fixo em repouso
(painel com `scroll`, é o padrão já aceito da tela) — confirmado medindo com `getBoundingClientRect` antes
desta tarefa. Com a linha de ETA, o painel cresce um pouco mais e em 320px o 2º card (não selecionado) pode
nascer parcialmente atrás do rodapé também — mas rolar revela tudo (medido: `pagamento`/`mapbox` saem
completamente acima do `footer.top` depois de `scrollTop = scrollHeight`). O CTA (`continue-to-confirmation-button`)
é o próprio rodapé fixo, nunca coberto. Nenhum elemento fica inalcançável.

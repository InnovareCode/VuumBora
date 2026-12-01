---
name: bug_m06_valor_atras_rodape_320
description: M06 (oferta.tsx) — cartão "Ganho estimado" ficava atrás do rodapé fixo em repouso, só a 320×568 com bairro longo (devEstado=texto-longo). Causa raiz, correção isolada no cartão de valor + cardsBlock, e como medir overlap de cartão x rodapé no AppShell.
metadata:
  type: feedback
---

**Achado da Íris (01/12/2026), separado da aprovação da C10 (M06 contra o mock de verdade).**
A 320×568, com `?devEstado=texto-longo` (bairros de nome longo empurrando o `cardsBlock` pra
baixo), o cartão "Ganho estimado" (`oferta-card-valor`) terminava 37px DENTRO do rodapé fixo
(`oferta-footer`) no estado de REPOUSO — só a metade de cima dos dígitos do valor aparecia. A
rolagem (`AppShell scroll`) resolve por completo (ScrollView de verdade,
[[bug_appshell_scroll_sem_flexgrow]] já corrigido antes) — o defeito é só não ter NENHUMA pista
visual de que há mais conteúdo abaixo, numa tela com 15s de decisão.

**Por que só a 320×568:** é o único tamanho da matriz padrão (320×568/360×800/390×844/430×932)
onde `compactHeight` (`windowHeight < 640`, já existia na tela pra trocar `MoneyText` de
`'display'` para `'heading'`) é `true` — as outras 3 larguras têm altura ≥ 800, sobra de sobra.

**Correção (isolada no cartão de valor + `cardsBlock`, SEM tocar ETA/rota — não faziam parte do
defeito e já truncam por conta própria com `numberOfLines`):**
- `cardsBlockCompact` (`compactHeight && ...`): `gap` de `spacing['2']` (8) pra `spacing['1']` (4)
  entre os 3 cartões.
- `valueCardCompact`: `paddingTop`/`paddingBottom` de `spacing['4']` (16, herdado de `card`) pra
  `spacing['1']` (4) + `marginTop: -spacing['1']` (aperta só o vão ANTES do cartão de valor,
  mantendo o vão ETA↔rota normal).
- `MoneyText size`: `'heading'` (28px) → `'title'` (22px) só quando `compactHeight` (era já
  condicional, só mudou o valor).

**Medido (`getBoundingClientRect` de `oferta-card-valor` x `oferta-footer`, estado de repouso,
SEM rolar):** antes, 320×568 com texto longo: overlap 37px. Depois: overlap 0px, margem 6px
(valor termina em y=426, rodapé começa em y=432). 360/390/430: overlap 0 nos dois (não regrediu).
Estado padrão (texto curto) a 320×568: margem 29px (bem folgada). `tools/qualidade-tela sondas
--telas M06` (`QUALIDADE_TELA_SAIDA_DIR` isolado): zero `sobreposicoes`/`ultrapassaViewport`/
`alvosPequenos`/`textoTruncado`/`contrasteReprovado` nas 8 combinações (4 larguras × padrão/
sem-rede). `npm run check` (boundaries+docker-context+support-channels+sem-cifra+typecheck nos 8
workspaces) verde.

**Como medir overlap de cartão x rodapé fixo do `AppShell`:** o `footer` do `AppShell` é
sibling DEPOIS do `ScrollView` no mesmo container flex (não é `position:absolute`) — então
"atrás do rodapé" não é sobreposição de camada, é o conteúdo da ROLAGEM ultrapassando a altura
visível ANTES de rolar. Para prová-lo: `getBoundingClientRect()` do card e do footer, comparando
`card.bottom` com `footer.top`, SEM chamar nenhum `scrollBy`/`mouse.wheel` — é exatamente o
estado de repouso que importa aqui.

Relacionado: [[project_m06_m10_onda4_padrao_premium]] (onde a tela nasceu),
[[bug_appshell_scroll_sem_flexgrow]] (por que a rolagem em si já funciona),
[[feedback_bootstrap_sessao_mock_qualidade_tela]] (como logar e chegar em `/oferta` sem UI).

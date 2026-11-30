---
name: bug_rnw_accessibilitystate_nao_vira_aria
description: react-native-web 0.21 IGNORA accessibilityState — selected/checked/disabled não chegam ao DOM como aria-*. Use as props aria-* direto (aria-selected, aria-checked, aria-pressed). Corrigido no DS em 27/11 (BottomTabBar, SegmentedControl, ListRow switch) e em 30/11 (StarRating, OnlineToggle).
metadata:
  type: feedback
---

**Fato (lido em `react-native-web/dist/modules/createDOMProps`):** só `aria-*` e os aliases `accessibilitySelected`,
`accessibilityChecked`… viram atributo. `accessibilityState={{ selected }}` não é lido. A Íris achou na onda 5: nenhuma aba
da `BottomTabBar` tinha `aria-selected` — o leitor de tela não sabia qual estava ativa. Tab real NÃO pega isso (o anel e a
cor estão certos); só `getAttribute('aria-selected')` pega.

**Correção no DS (27/11/2026):** `aria-selected={active}` na aba + `accessibilityRole="tablist"` no pai (tab sem tablist
não é aba para o leitor); idem no `SegmentedControl` (já tinha tablist); `aria-checked` no `ListRow` com `toggle`
(`role="switch"` exige). RN 0.88 lê `aria-selected`/`aria-checked` no iOS/Android também.

**Resolvidos no passageiro (27/11, correção da G6):** `RideCategoryCard` e `PaymentMethodOption` viraram role `radio` +
`aria-checked` dentro de `radiogroup` com nome, e Espaço ativa no web (`src/lib/radioSpaceKey.ts`: o RNW só aceita Espaço
em role button). Provado pelo atributo no DOM em Chromium e WebKit (`scratchpad/g6/aria-g6.mjs`).
**Resolvidos em 30/11/2026 (ressalvas do portão `c87ac9b`, ver `project_ds_dividas_c87ac9b_qa` da Íris):**
`StarRating` (`packages/ui/src/StarRating.tsx`) trocou `accessibilityState={{selected}}` por `aria-pressed` (role
continua `button`; `aria-selected` seria inválido ali) — confirmado no DOM real (Chromium, `aria-pressed` false→true
ao clicar a 3ª de 5 estrelas, as 3 primeiras viram `true`). `OnlineToggle` (`apps/driver/.../OnlineToggle.tsx`) ganhou
`aria-checked`/`aria-busy` direto + `onKeyDown` para Espaço (role `switch`, mesma causa raiz do
[[bug_rnweb_checkbox_aria_checked_e_espaco]]: RNW só aceita Espaço em role `button`/`menuitem`) — confirmado no DOM
real (`aria-checked` false→true depois de focar e apertar Espaço). `disabled` do `ButtonCore` chega pelo `disabled` do
Pressable (vira `aria-disabled` — medido na M06), não pelo `accessibilityState`.

**Como aplicar:** em componente novo, nunca `accessibilityState` para estado que o leitor precisa anunciar no web; e
provar com o atributo no DOM, não só com Tab.

Relacionado: [[bug_rnweb_checkbox_aria_checked_e_espaco]].

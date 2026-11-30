---
name: bug_chromium_scroller_focavel_sem_anel
description: Chromium torna focável por Tab o contêiner rolável sem alvo focável dentro (keyboard-focusable scrollers); o contorno dele é `auto` quase preto e o Tab parava num lugar invisível (P07, P07c, P08, M06). Correção no AppShell e como provar.
metadata:
  type: feedback
---

**Sintoma (Íris, portão da onda 4):** P07, P07c, P08 e M06 a 320×568 — o 1º Tab ia para um `DIV` com `overflow-y:auto`
(o `ScrollView` do `AppShell`) com `outline: auto 1px rgb(16,16,16)`: invisível sobre o fundo escuro. Só acontece
quando o conteúdo REALMENTE rola e não tem nenhum alvo focável dentro (a 390×844 a P07 nem rolava, o Tab ia direto ao
"Cancelar" do rodapé). Por isso o defeito só aparece a 320.

**Não é para tirar o foco** (`tabIndex=-1`): é por ele que quem usa teclado rola com as setas. É para dar anel.

**Correção (27/11/2026):** `useScrollFocusRing` no `AppShell` — `onFocus`/`onBlur` no `ScrollView` só reagem quando
`isOwnFocusEvent(event)` (`target === currentTarget`; o foco de filho BORBULHA no React web) E `isFocusVisibleEvent`
(teclado, não mouse). O anel é uma camada irmã depois da rolagem (`focusRingLayerStyle('inside', radius.md)`), com
`top`/`height` do `onLayout` da rolagem; `NO_BROWSER_OUTLINE` na rolagem enquanto ele aparece. Nativo: nada muda.

**Prova (scratchpad/ds-dividas/rolagem.mjs e anel.mjs):** Tab → camada aparece (4 lados amarelos); Tab seguinte → some;
clique do mouse → nada. Detector de "rolável" que use `scrollHeight > clientHeight` acusa falso o CTA focado: a camada do
anel (absoluta, 4 px para fora) entra no overflow rolável do botão — olhe `overflowY` junto.

Relacionado: [[bug_sombra_do_filho_cobre_outline_do_pai_rnw]], [[bug_appshell_scroll_sem_flexgrow]].

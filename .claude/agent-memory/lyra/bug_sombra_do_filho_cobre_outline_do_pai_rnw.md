---
name: bug_sombra_do_filho_cobre_outline_do_pai_rnw
description: No react-native-web, a sombra (boxShadow) de um FILHO é pintada POR CIMA do outline do pai — o anel de foco do CTA saía escurecido embaixo ("cortado"). Também vale para contêiner de rolagem: o conteúdo cobre o outline inset. Correção: anel como camada (último filho), focusRingLayerStyle.
metadata:
  type: feedback
---

**Sintoma (Íris, M10 e outras, 27/11/2026):** anel de foco do `PrimaryButton` no `FooterActions` "cortado embaixo".
Medido: o anel estava inteiro, mas a base saía `rgb(192,153,0)`, esquerda `218,174,0`, topo `241,192,0` — contra
`255,204,0` em todos os lados quando eu removia a sombra do filho pelo DOM. Nos recortes apertados da Íris (alvo + 6 px)
a base escurecida parece cortada.

**Causa raiz:** o `ButtonCore` põe o anel como `outline` no `Pressable`, e a sombra `elevation.cta` (0 4 12 .45) no FILHO
(o gradiente). No RNW todo `View` é `position:relative; z-index:0` — cada filho vira contexto de empilhamento e é pintado
DEPOIS do contorno do pai. A sombra do filho escurece o anel por cima. ListRow (sem sombra no filho) não sofre — medido.

**Correção:** `focusRingLayerStyle(placement, radius)` em `useFocusRing.ts` — o anel vira um `View` absoluto, ÚLTIMO
filho do alvo (pintado por cima da sombra), mesma geometria do outline (2 de vão + 2 de traço, raio + 4), e
`NO_BROWSER_OUTLINE` no alvo para não somar o contorno padrão. Mesma técnica que a `BottomTabBar` já usava.

**Mesma causa, outro lugar:** `outline` inset num `ScrollView` também ficaria por baixo do mapa/cartões. Por isso o anel
da rolagem do `AppShell` é camada IRMÃ depois da rolagem, posicionada pelo `onLayout` (sem embrulhar a rolagem num `View`
novo, que mudaria o layout de todas as telas).

**Como aplicar:** antes de usar `focusRingStyle` (outline) num alvo, olhar se algum filho tem `boxShadow` ou é um
contêiner com conteúdo opaco por cima da borda — se sim, use a camada. Prova: amostrar a cor da linha do anel a 3 px da
borda nos 4 lados, com e sem a sombra (`el.style.boxShadow='none'` no DOM) — `scratchpad/ds-dividas/causa-anel.mjs`.

Relacionado: [[bug_webkit_foco_invisivel_em_pressable_anel_compartilhado]], [[bug_chromium_scroller_focavel_sem_anel]].

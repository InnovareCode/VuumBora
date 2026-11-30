---
name: bug_rnsvg_props_acessibilidade_vazam_dom_web
description: `accessibilityElementsHidden`/`importantForAccessibility` no `<Svg>` do react-native-svg viram atributo de DOM no web e geram console.error do React (toast vermelho de dev cobrindo o CTA na captura).
metadata:
  type: feedback
---

Na G6 (27/11/2026), o `RouteOverlay` (`apps/passenger/src/components/map/RouteOverlay.tsx`) recebeu
`accessibilityElementsHidden importantForAccessibility="no-hide-descendants"` no `<Svg>`. No web, o react-native-svg
repassa props desconhecidas ao elemento `<svg>`, e o React reclama ("React does not recognize the `%s` prop on a DOM
element"). O toast de erro do modo dev aparece por cima do rodapé e entra na captura/sonda como sobreposição.

**Causa raiz:** `Svg` não é `View`: o react-native-web não filtra as props de acessibilidade do RN nele.

**Como evitar:** nunca pôr props de acessibilidade do RN no `Svg`. Para esconder o desenho do leitor, envolver num `View`
`accessible` com `accessibilityRole="image"` e a descrição em texto (os filhos somem da árvore de acessibilidade). Mesma
família do [[bug_svg_rotation_origin_vira_transform_origin_invalido]].

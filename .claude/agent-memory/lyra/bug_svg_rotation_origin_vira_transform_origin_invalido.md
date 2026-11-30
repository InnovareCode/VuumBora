---
name: bug_svg_rotation_origin_vira_transform_origin_invalido
description: react-native-svg no web traduz `rotation`+`origin` de um `<Circle>` num `transform-origin` CSS com sintaxe errada ("22  22", sem unidade) — o DOM acusa "Invalid DOM property transform-origin" e o LogBox de desenvolvimento cobre a tela por cima, interceptando toques. Achado em 27/11/2026, M06 (`OfferCountdown`).
metadata:
  type: bug
---

**Sintoma:** `OfferCountdown` (anel de contagem, M06) usava `<Circle rotation={-90} origin="22, 22" .../>`
(react-native-svg) pra girar o início do traço pro topo (12h em vez de 3h). No Chromium, isso gerava
`console.error("Invalid DOM property \`%s\`. Did you mean \`%s\`? transform-origin transformOrigin")`
a cada render. O Expo dev mostra esse erro como toast (`#error-toast`)/LogBox por cima da tela — e
ele ficava exatamente sobre o botão "Recusar" no rodapé, interceptando o clique (achado real num
roteiro Playwright ao vivo da Íris: `locator.click()` timeava porque o toast, não o botão, recebia o
evento).

**Causa raiz:** `rotation`/`origin` do `Circle` do react-native-svg, no adaptador web, viram um
`style.transformOrigin` cujo valor vem formatado como `"${originX}, ${originY}"` — dois números
separados por vírgula/espaço, SEM unidade (`px`). CSS `transform-origin` exige unidade (`22px 22px`),
então o navegador rejeita o valor como inválido, e React avisa que a prop (que chegou crua até o DOM)
não é reconhecida.

**Correção:** girar o `<Svg>` INTEIRO por `style` do React Native puro (`transform: [{ rotate: '-90deg'
}]`), nunca o `Circle` por `rotation`/`origin`. Resultado visual idêntico (o traço ainda começa no
topo), sem passar pelo código de `origin` do react-native-svg que gera a CSS inválida.

**Como generalizar:** qualquer prop `rotation`/`origin`/`scale`+`origin` de uma forma do
react-native-svg no web é suspeita — prefira girar/escalar o elemento `<Svg>` (ou um `View` pai) via
`style.transform` do RN sempre que o efeito visual for equivalente, em vez de usar os atributos
nativos de transformação do SVG.

Relacionado: [[project_m06_m10_onda4_padrao_premium]].

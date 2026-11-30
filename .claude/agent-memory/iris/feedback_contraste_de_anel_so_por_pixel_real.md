---
name: feedback-contraste-de-anel-so-por-pixel-real
description: Para contraste de anel de foco, getComputedStyle().backgroundColor subindo ancestrais pode achar o fundo ERRADO (a propria linha/row destacada) em vez do fundo real por tras do traco -- so o pixel do screenshot (focado x desfocado) da o numero certo
metadata:
  type: feedback
---

**O que deu errado (quase):** medindo o G-22 (`RouteInputCard`, campo de destino) em WebKit, subi os ancestrais do
`<input>` focado via `getComputedStyle(el).backgroundColor` ate achar o primeiro nao-transparente, para comparar
contra a cor do `outline`. Deu 9,44:1 contra um fundo `rgb(31,43,61)` -- a cor que a PROPRIA linha (`row`) assume
quando focada (`rowFocused`, destaque de fundo em QUALQUER foco). Mas o `outlineOffset` e 'outside' (2pt FORA da
caixa do `row`): o pixel que realmente fica atras do traco do anel e o fundo do CARTAO por tras (`role.surface`,
`rgb(17,27,42)`), nao o fundo da linha. Amostrando o PIXEL de verdade do screenshot (`recortarElemento` +
comparar focado x desfocado no ponto exato onde a imagem muda, `probes/anel-utils.mjs`) deu **11,44:1** -- o mesmo
numero que a Lyra tinha medido em Chromium, confirmando que minha primeira conta (por CSS) estava errada, nao o
componente.

**Por que:** `background-color` computado de um ancestral describe a cor QUE AQUELE ELEMENTO PINTA dentro da sua
propria caixa -- nao o que esta visualmente por tras de um `outline` com offset positivo, que fica FORA da caixa
de todo mundo que tem fundo proprio delimitado aos seus limites. Caminhar ancestrais por CSS e uma HIPOTESE sobre
o que esta atras; so o pixel renderizado prova.

**Como aplicar:** para contraste de ANEL (outline/borda de foco), nunca inferir o fundo por `getComputedStyle`
subindo a arvore -- usar a mesma tecnica da sonda oficial (`probes/foco.mjs`/`anel-utils.mjs`): tirar screenshot
focado e desfocado do MESMO recorte, achar o pixel onde a maior mudanca de contraste ocorre (esse e o traco do
anel) e comparar esse pixel contra um pixel 2-3px mais pra fora (o fundo real). Para contraste de TEXTO (sem
offset, sem `outline`), `getComputedStyle` costuma bastar porque o texto e o fundo resolvido ficam na mesma caixa.

Ver [[project-g22-routeinputcard-ring-webkit]], [[medir-antes-de-afirmar]] (skill da equipe).

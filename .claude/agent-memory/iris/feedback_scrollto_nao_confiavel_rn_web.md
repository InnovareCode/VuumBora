---
name: feedback-scrollto-nao-confiavel-rn-web
description: element.scrollTo() direto no DOM não é confiável contra o ScrollView do React Native Web — usar mouse.wheel (scroll de verdade) e esperar o layout assentar (textos legais/conteúdo assíncrono) antes de medir posição de elementos no fim do scroll
metadata:
  type: feedback
---

Testando "nada fica atrás do rodapé fixo depois de rolar até o fim" (P02b, cadastro do passageiro), a primeira
versão do script achava a `div` com maior `scrollHeight > clientHeight` e chamava `el.scrollTo({top:
el.scrollHeight, behavior:'instant'})`. Resultado: **falso positivo de overlap** em 2 de 4 larguras — o
`scrollTop` voltava a 0 sozinho logo depois (`ScrollView` do React Native Web não assume scroll programático
direto no DOM do jeito esperado), então a medição seguinte via pegar o campo na posição ONDE ELE ESTARIA sem
rolar, não onde está depois de rolar de verdade.

**Dois cuidados, os dois confirmados por captura de tela antes de eu reportar como bug** (regra
[[medir-antes-de-afirmar]] da equipe):
1. **Scroll de verdade:** `page.mouse.move(x,y)` + `page.mouse.wheel(0, N)` repetido (como um dedo/roda de
   mouse real), não `scrollTo()` direto no elemento.
2. **Esperar o layout assentar antes de medir:** conteúdo que chega de forma assíncrona (aqui, os textos legais
   do `LegalConsentFields`) ainda muda a altura do formulário ~120px DEPOIS do primeiro render do botão —
   `scrollHeight` lido cedo demais subestima o quanto falta rolar. Esperar o ÚLTIMO elemento do formulário estar
   montado + um `sleep` curto antes de rolar e medir.

Depois dos dois ajustes, a mesma checagem passou nas 4 larguras — confirmado por screenshot que o campo
aparecia inteiro, sem sobreposição.

Ver [[project-f08b-e-p02b-qa]].

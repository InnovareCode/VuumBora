---
name: feedback-numberoflines-webkit-line-clamp-no-leaf
description: ao medir `numberOfLines`/webkit-line-clamp do RN Web pelo navegador, ler o computed style do nó-FOLHA que tem o texto, não de um `<div>` ancestral — senão lê vazio e acusa falso negativo
metadata:
  type: feedback
---

Testando a correção do `ListRow` (`valueLines`, ressalva P04 da onda 2, `ea1ad77`), meu primeiro roteiro
Playwright pegava `locator('div', { hasText: trecho }).first()` para ler `webkitLineClamp` — isso casa com o
PRIMEIRO `<div>` ancestral que contém o texto (geralmente o wrapper da linha inteira, que não tem o estilo),
não o nó real que a RNW estiliza. Resultado: `webkitLineClamp: "none"` nos dois casos (lugar salvo e
resultado de busca), que eu quase reportei como "a correção não funcionou".

**Como percebi antes de reportar:** script `debug-p04.mjs` à parte, que desce recursivamente pelos filhos do
elemento até achar o nó SEM FILHOS cujo `textContent` contém o trecho buscado — aí sim o `computedStyle`
mostra `webkit-line-clamp: 2` (a RNW aplica o `numberOfLines` como estilo inline no próprio `<div dir="auto">`
que envolve o texto, não num ancestral). Rodando a mesma função no roteiro principal, os dois casos passaram.

**Regra:** para medir `numberOfLines`/line-clamp pelo navegador, sempre achar o nó-folha (sem filhos) com o
texto antes de ler o computed style — nunca confiar em `locator('div', {hasText})` que pode casar um
ancestral. Ver [[medir-antes-de-afirmar]].

Ver [[project-portao-onda2-telas-casa-qa]] (ressalvas `ea1ad77`).

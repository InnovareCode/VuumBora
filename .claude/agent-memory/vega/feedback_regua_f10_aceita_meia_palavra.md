---
name: feedback-regua-f10-aceita-meia-palavra
description: O critério (A) da F10 aceita resultado que só divide UMA palavra com a rua pedida — ajuste de ordenação que premia isso sobe a nota e piora a busca; sempre olhar os primeiros resultados, não só a porcentagem
metadata:
  type: feedback
---

O `streetNameSanityCheck` da F10 (`apps/api/scripts/geocoding-sample-natal.mjs`, copiado em
`apps/api/test/helpers/f10-evaluation.ts`) aprova se a palavra MAIS LONGA bate OU metade das palavras bate. "Rua Elisa
Vilaça" → "Rua Elisa Regina, Parnamirim" passa (1 de 2). Em 27/11 (G3) um ajuste meu de ordenação ("rótulo com qualquer
palavra da rua vai primeiro") subiu a amostra de 92 para 96 — e piorou o produto: puxou "Rua Elisa Regina" (outra cidade),
"Rua Luiz Bezerra" (São Gonçalo), um consultório "Dr. … Rocha" e uma escola "Chapeuzinho Vermelho" para o topo, no lugar do
centro do bairro certo. Desfeito: a faixa de cima exige RUA (rótulo começa com tipo de logradouro), do MESMO tipo e com o nome
INTEIRO.

**Why:** a métrica era a régua de aceite (≥ 90%); otimizar contra ela sem olhar os casos é Goodhart.

**How to apply:** em qualquer mudança de busca/ordenação, listar o primeiro resultado dos 100 casos (o teste imprime os que
falham; para os que passam, rodar a listagem completa) e conferir os "OK" duvidosos. Relatar o número da régua E os falsos
positivos/negativos caso a caso. Ver [[feedback-match-code-confidence-nao-prova-endereco]] e [[project-g2-g4-geo-cotacao]].

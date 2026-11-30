---
name: feedback-harness-g6
description: Armadilhas e receitas da QA da G6 (geo/cotação do passageiro, 27/11/2026) — erros do MEU harness que quase viraram achado, como provocar cada erro do contrato por caminho real e a sonda de foco por pixel
metadata:
  type: feedback
---

**Erros do meu harness (pegos antes de reportar):**
- Rota como argumento no Git Bash virou `C:/Program Files/Git/` DE NOVO (já estava em [[feedback-harness-onda4]]).
  Sempre `MSYS_NO_PATHCONV=1` quando o argv tem `/`.
- Meu formatador esperado dizia "78 min"; o app escreve "1 h 18 min" (certo). Copiar a regra de formatação inteira.
- Meu "texto > 100 caracteres" tinha EXATAMENTE 100. Imprimir `.length` do dado de teste antes de concluir.
- `setGeolocation` + "Centralizar" "não funcionou": é o `maximumAge: 60_000` do app (cache do navegador). Só depois de
  61 s a posição muda. É achado (ressalva), mas a prova precisa da espera real.
- O JSON do WebKit da Lyra tinha 2 checagens (sobrescrito por um script menor). Conferir a evidência, não o relato.

**Receitas de caminho real no mock K0 (`window.__vuumboraGeo`, só __DEV__ web):**
- Servidor venceu e o aparelho não: `control.expireQuote('quote-mock-N')` num laço de 1..500 (ids sequenciais).
- Aparelho venceu: `page.clock.install({time: Date.now()})` ANTES do goto e `fastForward('05:01')` na P06.
- Categoria só na cotação nova (testa a ponte): `control.setCategoryEnabled('pet', true)` antes da P05.
- Categoria some entre cotar e pedir: `setCategoryEnabled(escolhida, false)` + vencer → revela a troca silenciosa.
- `failNextOn(op, code, times)` por operação; a busca faz 2 chamadas (times 2).

**Sonda de foco por pixel (vale para anel "outside", onde a sonda oficial erra):** Tab → recorte do alvo + 7 px →
`blur()` → mesmo recorte → contar pixels que VIRARAM amarelo (r>215, 170<g<230, b<90). Anel visível ≥ metade do
perímetro. Matou o mutante que tira o anel dos atalhos; `outline:auto` do navegador dá 0 (é branco).

Comandos > ~180 s vão para segundo plano sozinhos; esperar com `until grep -q ...; do sleep 5; done`.
Ver [[project-g6-passageiro-geo-cotacao-qa]].

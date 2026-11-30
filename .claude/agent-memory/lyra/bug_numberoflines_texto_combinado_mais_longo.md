---
name: bug_numberoflines_texto_combinado_mais_longo
description: numberOfLines calibrado para um texto curto corta no meio da palavra quando o texto fica mais longo (ex. combinar distância+tempo onde antes só tinha distância) — medir o PIOR caso de conteúdo, não só a largura.
metadata:
  type: bug
---

`numberOfLines` é calibrado contra um CONTEÚDO específico, não só contra uma LARGURA de tela — mudar o texto
(ex.: juntar duas informações que antes eram exibidas separadas, ou acrescentar um campo) pode estourar um
`numberOfLines` que já tinha sido medido e documentado como suficiente pro texto ANTIGO.

**Caso real (F08b, VuumBora):** `NewRideOfferCard` mostrava só distância ("2,3 km até o embarque",
`numberOfLines={2}`, comentário documentava a medição em 360px). Ao acrescentar o tempo até o embarque na
mesma `Text` ("2,3 km • 6 min até o embarque"), o caso normal ainda cabia — mas o PIOR caso (quando distância
E tempo arredondam a zero: "menos de 100 m • menos de 1 min até o embarque", bem mais longo) cortava a
palavra "embarque" pra "o ..." com `numberOfLines={2}`, tanto em 390px (duas colunas) quanto variações
menores. Corrigido subindo pra `numberOfLines={3}`, medido de novo no navegador com o valor 0 (que dispara o
texto mais longo) explicitamente, não só com o valor "de vitrine".

**Como evitar:** ao adicionar conteúdo a um `Text` com `numberOfLines` já calibrado, sempre testar o PIOR
caso de tamanho de string daquele campo (não só o dado de demonstração "bonito") antes de considerar a
medição válida — ver [[project_f08b_ride_mock_adapter]].

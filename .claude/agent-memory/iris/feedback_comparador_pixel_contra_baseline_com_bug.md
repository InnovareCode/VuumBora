---
name: feedback-comparador-pixel-contra-baseline-com-bug
description: comparação pixel a pixel reprova correção boa quando a linha de base em si tinha um bug conhecido — abrir a captura a olho antes de confiar só no ratio
metadata:
  type: feedback
---

Na reabertura do portão da onda 0 (F09, `a03961e`), P02a/P02b/M02 saíram "reprovadas" pelo comparador de pixel
(`ratio` 0,29–0,55) depois de uma correção que só deixou as telas MELHORES (seta de voltar saiu do fluxo, logo
parou de esticar). O comparador estava certo tecnicamente (os pixels mudaram muito), mas a leitura "reprovado =
ruim" estava errada: a linha de base contra a qual ele compara tinha DOIS bugs (um da onda 0, um pré-existente em
`main`); a tela corrigida diverge dela de propósito.

**Regra para não repetir o erro:** antes de aceitar um "reprovado" do comparador como regressão, perguntar "a
linha de base tem algum bug JÁ CONHECIDO que a mudança deveria corrigir?" Se sim, o `ratio` alto pode ser a prova
de que o fix funcionou, não de que algo quebrou — abrir a captura a olho e rodar as sondas de geometria
(sobreposição, viewport) para julgar de verdade, em vez de aceitar o resumo numérico sozinho.

Ver [[project-portao-onda0-brandlogo-regressao]] para o caso completo.

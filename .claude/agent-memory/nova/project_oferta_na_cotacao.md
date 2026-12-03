---
name: project-oferta-na-cotacao
description: Decisão N23 (01/12/2026) sobre disponibilidade e tempo até o embarque na cotação. Sem valor fixo, sem Matrix na cotação, faixa calculada por linha reta e cache por célula, fatia C5b. Exibir minuto é decisão do dono
metadata:
  type: project
---
N23 (01/12/2026), levantada no C7. O `POST /v1/quotes` (G3/G4) nunca calculou `availability` nem `pickupEtaS`. O adaptador http preenchia com 'high' e 300 s.
- Decidi que valor fixo com tipo de dado real fica PROIBIDO. Até o C5b o adaptador devolve `availability: 'unknown'` e `pickupEtaRangeS: null`. O `pickupEtaS: number` sai do `CategoryQuote`.
- A Matrix fica fora da cotação. O teto de 55/min do `MatrixMinuteBudget` é dividido com o despacho, e 1 cotação/s consumiria tudo, derrubando o caminho crítico para a linha reta. A cotação usa linha reta × 1,4 a 25 km/h e uma consulta só para todas as categorias, com cache por célula de ~1 km e 30 s.
- Faixa, nunca minuto exato. Mesmo com a Matrix, o número só mede a ida do motorista mais próximo e ignora as recusas do despacho sequencial (15 s cada).
- Privacidade: com poucos motoristas, disponibilidade por categoria permite localizar um motorista. Para categoria com requisito especial (motorista_mulher, pet), só disponibilidade com raio máximo, sem faixa de tempo. Precisa de revisão do Órion.
- Fica com o dono: exibir minutos (faixa) ou só o rótulo de disponibilidade, e o texto da mensagem.

**Why:** a tela de categoria tirou o "chega em N min" na G6, então o valor fixo ainda não estava visível. O R5 do plano-sistema promete justamente `availability` para a categoria de nicho. Um 'high' fixo inverte essa proteção no começo de Natal, quando há poucos motoristas.
**How to apply:** ao revisar o C7/C5b/C9, partir daqui. Ver [[project-plano-m5]] e [[project-contrato-corrida]]. Gatilho para usar a Matrix na cotação: só com orçamento separado e calibração medida (estimativa × chegada real, C14).

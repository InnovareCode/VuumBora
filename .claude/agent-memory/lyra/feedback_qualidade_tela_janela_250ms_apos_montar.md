---
name: feedback_qualidade_tela_janela_250ms_apos_montar
description: A ferramenta qualidade-tela fotografa ~700 ms depois do pushState, e a rota leva ~500 ms para montar no Metro de dev — sobram ~250 ms. Estado que depende de chamada assíncrona com atraso simulado sai "carregando" na captura e nas sondas.
metadata:
  type: feedback
---

Medido na G6 (27/11/2026) com um `MutationObserver` + `performance.now()` instalado por `addInitScript`: `pushState
/destino` em 3671 ms, a P04 aparece em 4166 ms, a FOTO em 4414 ms. O `aguardarConteudo` do `auth-bootstrap.mjs`
volta na hora (a P03 já tem texto na página), então a espera real é só o `waitForTimeout(700)` contado do `pushState`.

**Sintoma:** P05 sempre em esqueleto ("cotando") e P04 com a busca/pino "carregando" nas capturas, mesmo com a tela
certa num script próprio que esperava 2,5 s. Pior: as SONDAS também medem esse estado — o portão "verde" não tinha medido
a lista de categorias.

**Causa raiz:** mock com `delayMs` 350 e duas chamadas em série (cotação + categorias), debounce de busca aplicado
também ao texto que já chega preenchido, e a busca reiniciando quando a posição chegava (dependência no `useEffect`).

**Como evitar:** atraso do mock curto (40 ms), dados de apoio pré-carregados no módulo (categorias), debounce só para
digitação (1ª execução imediata), e dependências que não reiniciam a chamada (posição lida por `ref`). Conferir SEMPRE o
PNG cru da captura do estado "padrão" antes de aceitar as sondas — e medir a linha do tempo com o
`scratchpad/g6/timing2.mjs` (observador + marcas) quando a captura discordar do script próprio.
Relacionado: [[bug_qualidade_tela_saida_compartilhada_entre_agentes]], [[project_g6_passageiro_geo_cotacao]].

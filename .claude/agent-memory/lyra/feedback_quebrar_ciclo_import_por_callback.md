---
name: feedback_quebrar_ciclo_import_por_callback
description: Como quebrar um ciclo de import entre store e módulo auxiliar (ex. simulador/orquestrador) sem reestruturar quem chama quem — injeção de callback em vez de o módulo auxiliar importar a store.
metadata:
  type: feedback
---

Quando dois módulos se importam um ao outro (ex.: uma store Zustand chama funções de um módulo "simulador"/
"orquestrador", e esse módulo chama `useXStore.getState()` de volta pra aplicar o resultado — Metro acusa o
ciclo), a correção que preserva a API pública de ambos é: o módulo auxiliar NUNCA importa a store. Em vez
disso, a função que a store chama recebe os setters que precisa como parâmetro (`callbacks`), e a própria
store monta esse objeto inline usando seu `set`/`get` no ponto de chamada.

**Por quê:** reestruturar "quem chama quem" (ex. mover a orquestração pra fora da store, pras telas
chamarem) muda a API pública e pode quebrar timing crítico (ex. uma tela que navega synchronous logo depois
de chamar a ação). Com a injeção de callback, a ASSINATURA pública da store não muda nada — só o import
interno. Resultado: só UM lado do ciclo importa o outro (store → auxiliar), nunca os dois.

**Como aplicar:** sempre que um módulo "B" existe só para ser chamado por um módulo "A" e precisa escrever de
volta no estado de "A", dê a B uma interface de callbacks tipada (`interface XCallbacks { onY(...): void }`)
em vez de deixar B importar o módulo de estado de A. Funciona mesmo quando B também precisa buscar dados
assíncronos (ex. uma API mock) antes de chamar os callbacks — ver [[project_f08b_ride_mock_adapter]] para um
caso real (simulador de corrida ↔ store do passageiro, VuumBora).

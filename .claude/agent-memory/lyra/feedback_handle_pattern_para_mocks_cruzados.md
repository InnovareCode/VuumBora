---
name: feedback_handle_pattern_para_mocks_cruzados
description: Como um mock de uma área afeta de verdade o estado mockado de outra área, sem alargar a Port pública nem importar um mock dentro do outro — padrão "handle" (port + gancho).
metadata:
  type: feedback
---

Quando uma ação de uma área (bloquear passageiro) precisa produzir um efeito real em OUTRA área já
mockada (cancelar a corrida ativa do mesmo passageiro, A-BLOQ), a tentação é: (a) importar o mock da
outra área por dentro do seu, acoplando os dois arquivos, ou (b) deixar o efeito só no comentário/JSDoc
e nunca acontecer de fato no mock — o que vira dado falso (mesma família de bug de
[[feedback_mockbadge_honestidade_por_modo]]: o mock "responde 200" mas não se comporta como o real).

Padrão usado (A-BLOQ, `apps/admin/src/api/adminTripMock.ts`): a factory pública continua
`createMockXAdapter(options): XPort` (compatibilidade com quem já a chama, inclusive testes
existentes), e ganha uma irmã `createMockXHandle(options): { port: XPort; gancho: (...) => T }` que
devolve a MESMA porta + uma função solta que fecha sobre o mesmo estado interno (a mesma `Map`/array
da closure). Quem monta a `Api` (`src/api/index.ts`) cria o `handle` UMA vez, usa `.port` para a porta
normal e passa o `.gancho` como opção para o mock da OUTRA área — nenhum dos dois mocks importa o
outro, e o tipo público (`XPort`) não cresce com um método que só faz sentido para o outro mock.

**Por que não simplesmente alargar `XPort` com o método novo:** o adaptador HTTP real não teria essa
operação (ela não existe como chamada de rede — é só a FORMA do mock produzir o mesmo efeito colateral
que o serviço real produz numa transação). Pôr o gancho na interface pública confundiria "isto é uma
rota" com "isto é um atalho só do ambiente de demonstração".

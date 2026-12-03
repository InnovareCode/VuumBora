---
name: feedback_mutacao_em_arquivo_editado_ao_vivo_por_outro_agente
description: Ao testar mutação num arquivo que outro agente está editando em paralelo (achei um "modificado desde a última leitura"), usar Edit por string-alvo, nunca Write/overwrite inteiro — senão a mutação apaga o trabalho em voo do outro agente
metadata:
  type: feedback
---

Na QA da C15 ([[project_c15_operacao_ao_vivo_admin_qa]]), fui mutar uma linha de
`apps/api/src/trips/admin-service.ts` pra provar que meu teste pegava a ausência do `insertAuditLog`. O
`Edit` avisou: "o arquivo foi modificado no disco desde a última leitura". Olhei o `git diff` depois: o
arquivo tinha ganhado ~50 linhas novas (uma rota de SOS que o Vega estava escrevendo ao vivo, em paralelo,
sem eu saber) entre minha leitura original e minha edição.

**Por quê importa:** se eu tivesse usado `Write` (reescrita do arquivo inteiro, com o conteúdo que eu tinha
na cabeça da MINHA leitura antiga) em vez de `Edit` (substituição de uma string específica), teria apagado
silenciosamente as ~50 linhas que o Vega já tinha escrito — um "conflito de merge" dentro da MESMA sessão de
trabalho, sem controle de versão nenhum pra avisar (o arquivo nem estava commitado ainda). `Edit` troca só o
trecho que eu pedi; o resto do arquivo (incluindo o que mudou por fora de mim) permanece intacto, E a
mutação some de verdade quando eu reverto a MESMA string de volta ao original — confirmei com
`git diff --stat` mostrando só a contribuição do Vega, zero rastro meu, depois do revert.

**Como aplicar:** em qualquer sessão onde outro agente pode estar tocando o MESMO arquivo em paralelo
(normal num repo compartilhado com vários agentes simultâneos), fazer mutação de prova SEMPRE com `Edit`
(string única e específica o bastante pra não casar em outro lugar), nunca com `Write`. Depois de reverter,
conferir `git diff` no arquivo inteiro (não só a função que eu mexi) pra confirmar que sobrou exatamente o
que já estava lá antes de mim, mais o que o outro agente escreveu — nunca menos.

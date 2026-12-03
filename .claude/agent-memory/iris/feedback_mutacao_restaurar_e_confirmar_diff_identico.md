---
name: feedback-mutacao-restaurar-e-confirmar-diff-identico
description: Ao mutar código entregue (não commitado) de outro agente para prova de regressão, restaurar por Edit (nunca Write) e CONFIRMAR com git diff --stat/git status que o arquivo voltou byte-a-byte ao estado original antes de reportar
metadata:
  type: feedback
---

Regra: depois de qualquer mutação de prova num arquivo de outro agente que ainda não foi commitado,
restaurar com `Edit` (string-alvo exata, nunca `Write` — ver [[feedback_mutacao_em_arquivo_editado_ao_vivo_por_outro_agente]])
e DEPOIS confirmar com `git diff --stat <arquivo>` que a contagem de linhas bate com o que existia antes
da mutação (ou `git status --short` mostrando exatamente os mesmos arquivos `M`/`??` de antes). Não basta
"ler de novo e parecer certo" — comparar a CONTAGEM de inserções/deleções é barato e pega erro de espaço/
comentário residual que a leitura visual engana.

**Por quê:** mutação de prova em código ainda em voo (não commitado) de dois agentes paralelos
(Vega+Lyra) é uma operação de alto risco — se a restauração falhar silenciosamente (string errada, trecho
duplicado), a entrega do Atlas ao dono carrega uma regressão introduzida pela PRÓPRIA QA. Fiz 3 mutações
numa mesma rodada (`offer-service.ts`, `admin-route.ts`, `relation-service.ts`) e confirmei as 3 com
`git diff --stat` batendo exatamente com a contagem original (19/21/0 inserções) antes de seguir.

**Como aplicar:** sempre que a tarefa pedir "prova por mutação" sobre trabalho de outro agente ainda não
commitado — nunca só sobre código já commitado/próprio, onde `git diff` contra o commit anterior já serve
de rede de segurança automática.

Relacionado: [[feedback_mutacao_em_arquivo_editado_ao_vivo_por_outro_agente]].

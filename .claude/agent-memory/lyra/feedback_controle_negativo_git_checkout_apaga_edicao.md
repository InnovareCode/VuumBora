---
name: feedback_controle_negativo_git_checkout_apaga_edicao
description: Nunca desfazer um controle negativo com `git checkout -- <arquivo>` num arquivo que tem edição NÃO commitada — volta para o HEAD e apaga o seu trabalho. Copiar para o scratchpad antes e restaurar da cópia.
metadata:
  type: feedback
---

Na G6 (27/11/2026), para provar que `check-sem-cifra-g6.mjs` reprova, acrescentei uma linha com "R$ 23,90" em
`src/utils/rideQuoteFormatting.ts` e desfiz com `git checkout --`. O arquivo voltou para a versão do HEAD (a da F08b),
apagando a reescrita inteira da fatia — o `cp` de backup tinha ido para `/tmp`, que no Git Bash do Windows não é o
mesmo lugar que eu li depois. Só percebi pelo aviso de "arquivo mudou no disco".

**Why:** os commits são do Atlas; o meu trabalho vive todo no working tree até o fim da fatia. `git checkout --`,
`git restore` e `git stash` sem cuidado destroem exatamente isso.

**How to apply:** controle negativo em arquivo editado = (1) copiar o arquivo para o scratchpad (caminho absoluto),
(2) injetar a falha, (3) rodar a checagem, (4) copiar de volta e conferir com `git diff --stat`. Melhor ainda: injetar
num arquivo NOVO temporário dentro do alvo e apagá-lo depois. Relacionado: [[feedback_editar_preservando_fim_de_linha]].

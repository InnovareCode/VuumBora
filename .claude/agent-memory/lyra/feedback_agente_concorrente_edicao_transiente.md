---
name: feedback_agente_concorrente_edicao_transiente
description: `npm run check` reprovando num arquivo fora do seu limite de edição, que passava minutos antes, pode ser OUTRO agente (Vega/Cronos) editando o mesmo arquivo em paralelo na mesma working directory — não é seu bug, não reverta, reconfira antes de reportar.
metadata:
  type: feedback
---

**O que aconteceu (F09 onda 0, 22/11/2026):** no meio de uma sessão só em `packages/ui`, `npm run check` passou
limpo duas vezes (incluindo `apps/passenger`/`apps/driver`) e depois passou a reprovar `identityClient.ts` com
`TS4111` (`process.env.X` vs `process.env['X']`) — um arquivo que eu nunca abri nem tinha permissão de editar. Cheguei
a investigar fundo (`.expo/types/env.d.ts` ausente, versões de `@types/node`, `.env` faltando) antes de notar que
`git status` mostrava `identityClient.ts`, `metro.config.js` e `eas.json` como **modificados em relação ao HEAD**, e
o diff ia de um estado ANTIGO (committed) para um estado NOVO (disco) — ou seja, outro agente (Vega, pela cara:
`mode:'mock'` → `mode:'http'`, fatia F02/B4) estava editando esses arquivos AO VIVO, na MESMA working directory,
durante a minha sessão. Uma leitura seguinte (`git diff`/`tsc`) via o arquivo já corrigido por ele.

**Como reconhecer:** o arquivo reprovado (a) não está na lista de arquivos que você editou nesta sessão, (b) está
fora do seu limite de edição explícito, e (c) `git status`/`git diff` mostra conteúdo divergente do HEAD que você
não escreveu. Rodar o mesmo `tsc`/`check` de novo alguns minutos depois tende a confirmar: se o outro agente
terminou, já passa limpo sozinho.

**O que fazer:** NÃO reverter, NÃO "corrigir" o arquivo do outro agente (mesmo que pareça trivial), e não gastar
muito tempo investigando causa raiz num arquivo que não é seu. Reportar no handoff como observação (squad
trabalhando em paralelo na mesma pasta, não um worktree isolado) e reconferir com um `typecheck` isolado antes de
afirmar "quebrei" ou "não quebrei" nada — o estado no instante em que você rodou o comando pode já não existir mais
um minuto depois.

Relacionado: [[project_f09_onda0_premium_componentes]].

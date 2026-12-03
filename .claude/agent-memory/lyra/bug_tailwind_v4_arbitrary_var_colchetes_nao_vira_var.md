---
name: bug_tailwind_v4_arbitrary_var_colchetes_nao_vira_var
description: Tailwind v4.3.5 — `classe-[--minha-var]` NÃO vira `var(--minha-var)`; gera `propriedade:--minha-var` (CSS inválido, silenciosamente ignorado). Usar `classe-(--minha-var)`.
metadata:
  type: feedback
---

Nesta versão do projeto (`tailwindcss@^4.3.5`), a sintaxe de valor arbitrário com colchetes
referenciando uma custom property (`px-[--admin-gutter]`, `w-[--layout-desktop-sidebar-width]`)
**não** se expande para `var(--admin-gutter)`. O Oxide gera literalmente
`.px-\[--admin-gutter\]{padding-inline:--admin-gutter}` — uma declaração CSS inválida que o
navegador ignora de forma silenciosa. `tsc` passa, `vite build` passa, o bundle é gerado sem
warning. Só a MEDIÇÃO no navegador (`getBoundingClientRect`) expôs o bug: `padding-left`
computado veio `0px` e a sidebar, sem `width` nenhum aplicado, ficou do tamanho do conteúdo
(~325px em vez dos 272px do token).

A sintaxe certa nesta versão é com PARÊNTESES: `px-(--admin-gutter)`, `w-(--layout-desktop-sidebar-width)`,
`mb-(--admin-gap-header)`. Isso gera `padding-inline: var(--admin-gutter)` de verdade.

**Por quê:** a própria spec da Nova (`docs/padrao-layout-admin.md` §5.4) sugeriu a sintaxe de
colchetes como exemplo (`px-[--admin-gutter]`) — não é erro de digitação meu, é uma forma que
funcionou em versões/branches diferentes do Tailwind v4 e não funciona aqui. Sem medir no
navegador eu teria entregado a tela "pronta" com typecheck e build verdes e nenhum dos
paddings/larguras do padrão de layout realmente aplicados.

**Como aplicar:** toda vez que for referenciar uma custom property do projeto (`--admin-*`,
`--layout-*`, `--role-*` etc.) como valor de uma utilidade Tailwind dentro de `className`, usar
`utilidade-(--nome-da-variavel)`, nunca `utilidade-[--nome-da-variavel]`. E depois de escrever,
rodar `grep` no CSS gerado (`dist/assets/*.css` ou a saída do dev) por essa classe para confirmar
que o valor virou `var(...)` e não ficou literal — é mais barato que medir no navegador e pega o
erro antes. Ver também [[medir-antes-de-afirmar]] (skill) — foi exatamente este tipo de bug que
ela existe para pegar.

---
name: bug_pageheader_selo_ao_lado_recuava_h1
description: PageHeader do admin — selo do ícone ao lado do título empurrava o h1 para a direita, quebrando o x único da §7; corrigido empilhando o selo ACIMA do título.
metadata:
  type: project
---

Causa raiz: no desenho original do `PageHeader` (`apps/admin/src/components/PageHeader.tsx`), o
selo do ícone (`h-11 w-11`) e o título dividiam a mesma linha (`flex items-start gap-3` no
`<header>`). Como o selo só aparecia a partir de `sm` (`hidden … sm:flex`), o `h1.x` tinha dois
valores possíveis dependendo da largura: sem selo (mobile) `h1.x == Page.x`; com selo (desktop)
`h1.x == Page.x + 44 (selo) + 12 (gap)`. Isso quebrava o critério "x do h1 idêntico em todas as
telas da casca" (ver [[project_admin_padrao_layout_l0_l4]]) — só não aparecia na medição porque a
medição anterior comparava `h1.x` entre telas, não contra o `pageRoot.x` real em todas as larguras.

**Decisão do dono (03/12/2026)**: o selo sai da linha do título e vai **acima** dele, mesma borda
esquerda, em todos os tamanhos — e deixa de sumir no mobile (`hidden … sm:flex` removido). Como o
selo não compartilha mais linha horizontal com o `h1`, não tem como empurrá-lo: `h1.x` vira sempre
igual ao `x` do container de conteúdo, em qualquer largura, com ou sem ícone.

O vão selo → título usa `--admin-gap-heading` (12px) — mesmo papel que o `PageSection` usa entre
`h2` e o corpo (`docs/padrao-layout-admin.md` §3): é a mesma relação, um rótulo curto introduzindo o
que vem a seguir. Não inventei token novo.

**Padrão a generalizar**: quando dois elementos compartilham uma linha horizontal e um deles é
condicional por breakpoint (`hidden … sm:flex`), a posição-x de QUALQUER elemento à direita dele
varia com a condição — mesmo que pareça "só o ícone sobe/desce". Medir só numa largura (ou só
comparar entre telas, sem comparar contra o container) não pega isso. Ver também
[[bug_screenheader_title_fixo_trunca_320]] (outra vez um cabeçalho com regra condicional por
breakpoint escondendo uma quebra de contrato).

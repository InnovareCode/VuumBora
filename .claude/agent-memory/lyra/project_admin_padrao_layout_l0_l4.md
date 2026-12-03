---
name: project_admin_padrao_layout_l0_l4
description: Implementação completa do padrão de layout do admin (docs/padrao-layout-admin.md), fases L0-L4 — token layoutDesktop, Page/PageSection/StandaloneFrame, 13 telas migradas.
metadata:
  type: project
---

Spec: `docs/padrao-layout-admin.md` (autora Nova, 03/12/2026). Implementei as 5 fases inteiras
numa sessão só (03/12/2026):

- **L0**: `vuumbora.tokens.json` → v1.4.0, grupo `layoutDesktop` (sidebarWidth, contentFocus/Form/
  Detail/List). `apps/admin/scripts/generate-tokens-css.mjs` emite `--layout-desktop-*`.
  `global.css` ganhou `--container-focus/form/detail/list` (no `@theme`, vira `max-w-focus` etc.) e
  os papéis `--admin-gutter/page-end/gap-header/gap-section/gap-toolbar/gap-heading` (alias de
  `--space-*`, com troca por `@media`). Confirmei que `packages/tokens` NÃO lê `layoutDesktop`
  (só lê os grupos que nomeia — `typecheck` do workspace limpo).
- **L1**: `apps/admin/src/components/layout/{Page,PageSection,StandaloneFrame}.tsx` novos.
  `PageHeader` ganhou prop `badge`. `AppShell` lê os aliases (sidebar, header, `<main>`).
- **L2-L4**: as 13 telas da tabela §6 migradas — nenhuma usa `mx-auto max-w-*`/`className="mb-"`
  no `PageHeader`/`.module.css` própria de página (os três greps do critério de aceite voltam
  vazios). `DriverApplicationDetailPage.module.css` apagado.
- **P1/P2 do dono**: aplicadas as duas recomendações da Nova — E-mail/Segurança viraram
  `width="form"` alinhadas à esquerda (não mais `mx-auto`); Login/Ativar usam `max-w-focus` (448,
  era 384).

**Decisão de implementação não coberta explicitamente pela spec**: nas telas de detalhe
(`DriverApplicationDetailPage`, `DocumentReviewDriverPage`) o `PageHeader` agora é renderizado
SEMPRE (título placeholder — "Candidatura de motorista"/"Motorista" — enquanto carrega/erro/vazio),
em vez do `<h1 className="sr-only">` condicional que existia antes só para os estados sem dado.
Isso é mais consistente com o critério "x do h1 idêntico em todas as telas da casca" (§7): o
cabeçalho não pisca de lugar quando os dados chegam.

**Medido de verdade** (não só typecheck/build — ver [[bug_tailwind_v4_arbitrary_var_colchetes_nao_vira_var]]
para o bug que só a medição pegou): subi `npm run dev` numa porta separada com
`VITE_API_MODE=mock` forçado por env var (o `.env.local` do projeto aponta pra `http://localhost:3101`,
que não estava no ar), logado via login mock (`createMockAuthAdapter`, qualquer e-mail + senha 4+),
e usei `playwright-core` (instalado à parte, chromium já cacheado em
`C:/Users/.../AppData/Local/ms-playwright/chromium-1254`) para `getBoundingClientRect()` em 1920,
1440, 1280, 768 e 390px:
- `h1.x` idêntico em TODAS as telas da casca na mesma largura (ex.: 368px a 1440, 80px a 768,
  16px a 390) — tanto `list` quanto `form` quanto `detail`.
- Largura do container bate exatamente com a tabela §2 (1280/1088/928/720/358 para `list` em
  cada largura-alvo; 768/720 para `form`; 1152/1088 para `detail`).
- `focus` fora da casca (`StandaloneFrame center`) fica centralizado em 448px de verdade.
Capturas visuais (screenshot) confirmaram list/form/detail/driver/mobile — nenhum vazamento,
nenhum corte.

**Pendência**: L5 (medição formal + captura para o dono, descrita na spec como tarefa da Íris)
ainda não rodou como portão oficial — eu medi para provar a MINHA entrega, mas não é substituto
do processo de QA da Íris.

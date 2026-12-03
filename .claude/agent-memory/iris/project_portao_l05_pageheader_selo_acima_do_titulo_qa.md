---
name: project-portao-l05-pageheader-selo-acima-do-titulo-qa
description: QA independente do commit 871924e (selo do PageHeader para cima do título) — APROVADO, h1.x==container.x provado em 30 medições reais
metadata:
  type: project
---

Portão estreito pedido pelo Atlas: só o cabeçalho (`871924e`, sobre `dfa0352`/[[project-portao-l5-padrao-layout-admin-qa]]
já aprovado). **APROVADO.**

**Ambiente:** mesma receita do L5 (Postgres 18 isolado porta 5490, API real com segredos ad-hoc, admin via
`VITE_API_MODE=http`), reaproveitando `apps/api/.env`/`apps/admin/.env.local` *stale* que já apontavam pros
mesmos valores — não precisei sobrescrever nada. Login real (senha + TOTP) como `dono`. Tudo desmontado ao
fim (`pg_ctl stop` + `rmSync` do diretório, processos node mortos por PID, screenshots ficaram em
`.saida/layout-admin/l05-*`).

**Medido de verdade (Playwright, `getBoundingClientRect`/`getComputedStyle`), 30 pontos — nenhuma suposição:**
- **h1.x == container.x em TODAS as 30 combinações** (5 larguras × 5 telas com `icon` + 5 larguras da tela de
  detalhe com título longo), sem exceção. `list`/`form`/`detail` nos 3 tipos.
- **Selo aparece em 390** (mobile) nas 5 telas que passam `icon` — confirmado via `getComputedStyle().display`
  do `span[aria-hidden]`, não só visualmente.
- **Vão selo→título = 12px em TODA largura**, programático: `marginBottom` computado do selo bate com
  `--admin-gap-heading` (`--space-3`, fixo, sem override em media query — conferi o `global.css` linha a
  linha).
- **Título longo (seedei um nome de 67 caracteres via SQL na `driver_applications`)**: quebra pra 2 linhas em
  1280/768 e 3 linhas em 390 (`h1.height` = múltiplo exato do `line-height`), e o `h1.x` continua igual ao
  container em TODAS — o selo (ausente nessa tela, é `detail`, decisão anterior) não interfere.
- **`badge` (StatusPill) na tela de detalhe**: renderiza abaixo do título quando ele quebra, sem empurrar x.
- **`actions` (Usuários, "Criar usuário")**: não desloca o `h1` — fica no mesmo `flex-row justify-between`,
  confirmado em 1920/1440/1280/768/390 (empilha embaixo no mobile, como já era).
- **Não regrediu L03**: `containerWidth` bate PIXEL A PIXEL com a tabela §2 da spec nas 5 larguras × 3 tipos
  (ex. detail@1280=928, detail@1440=1088 — o teto que "nunca morde" nos tamanhos-alvo, exatamente como a Nova
  previu).

**Nuance que vale registrar, não é defeito:** `grep 'className="mb-'` em `PageHeader.tsx` AINDA bate — agora em
`mb-(--admin-gap-heading)` do selo. É o token certo (mesmo papel do `h2→corpo`), a spec §5.4 descreve essa
decisão explicitamente; o grep do §7 original é de antes dessa decisão e ficou com a letra desatualizada. Não
é um `mb-6` solto, é a forma aprovada — sinalizei ao Atlas para ajustar a redação do §7, não reprovei por isso.

Ver [[feedback-harness-l05-ambiente-de-teste-nao-deixe-npm-tocar-a-raiz]] para a armadilha séria desta sessão
(rodar `npm install` fora de um diretório isolado quase vazou dependência pro commit de outro agente).

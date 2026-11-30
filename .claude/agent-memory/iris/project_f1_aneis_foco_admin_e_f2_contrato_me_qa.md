---
name: project-f1-aneis-foco-admin-e-f2-contrato-me-qa
description: QA (30/11/2026, árvore de trabalho antes do commit) de duas frentes independentes -- anéis de foco do admin (Lyra) e contrato /me com email/emailVerified/phone (Vega) -- ambas APROVADAS
metadata:
  type: project
---

**FRENTE 1 (Lyra) — anéis de foco do admin: APROVADO.**
`UsersPage.tsx`/`DocumentReviewQueuePage.tsx`/`DriverApplicationsListPage.tsx` passam a usar `ring-inset` nos botões
e links de linha/cartão, e o anel do checkbox "Ver desativados" migrou do `label` (via `has-[:focus-visible]`,
invisível no alvo certo) para o próprio `<input>`.
- `node cli.mjs sondas --app=admin`: 32 combinações, `aneisDeMouse: 0` e `semIndicadorDeFoco: 0` em TODAS, com
  `alvosDeFoco` real (4/8/8/13 por tela) — não é zero vazio.
- Tab real (Playwright, Vite ao vivo porta 8213, `VITE_API_MODE=mock`, 390×844): checkbox mostra
  `boxShadow: ... rgb(255,255,255) 0 0 0 2px, rgb(110,168,255) 0 0 0 4px` no próprio input (ring-offset-2 real,
  visível, 20×20px). Botões "Trocar papel"/"Desativar" mostram `rgb(110,168,255) 0px 0px 0px 2px inset` —
  confirma [[feedback-boxshadow-inset-confirma-ring-inset-sem-pixel]].
- **Prova de que não é só esconder da sonda:** hover (mouse, SEM foco de teclado) no botão "Desativar" dá
  `boxShadow: none`, `borderColor` igual ao estado de repouso (`danger/0.4`, não satura) e fundo só com tingimento
  leve (`danger/0.1`) — a causa que a Lyra apontou (preenchimento sólido + borda saturada no hover virando "anel de
  mouse" aos olhos da sonda) está mesmo corrigida na CSS computada, não só no resultado da sonda.

**FRENTE 2 (Vega) — contrato `/me` com `email`/`emailVerified`/`phone`: APROVADO.**
`apps/api/src/domain/auth.ts` (`AccountProfile`), `identity-repository.ts` (`findAccountProfileById`),
`identity-service.ts` (`getAccount` agora devolve `AccountProfile`), espelhado em `packages/api-client` (tipos,
http-adapter com parse estrito, mock-adapter com normalização de telefone DUPLICADA mas IDÊNTICA à de
`apps/api/src/domain/phone.ts`, linha a linha).
- `apps/api` suíte completa: **713/713** (Postgres real, cluster em `scratchpad/pg5490`, porta 5490 — já existia de
  sessão anterior, só precisei religar com `pg_ctl start`). Inclui os 2 testes novos: `/me` devolve os 3 campos
  (telefone ausente = `null`, nunca `''`); login/register/logout-all **não** ganharam os campos (assert exato do
  `Object.keys`).
- `packages/api-client` suíte completa: **456/456**. `http-adapter` rejeita (`unknown`) email ausente/vazio,
  `emailVerified` ausente/não-booleano, `phone` ausente OU `''` (só `null` explícito ou string não-vazia passam).
- **Mutação de prova (não só "testes verdes"):** adicionei de propósito `email: 'leak-mutante-iris@...'` na resposta
  de `register` em `auth-route.ts`, roda só o teste `EXCLUSIVOS` → falha com mensagem exata ("register não devolve
  e-mail"); revertido, `git diff` limpo depois. O teste novo PROTEGE de verdade, não é decorativo.
- **PP-12 (histórico do motorista sem contato do passageiro) intacto:** o diff não toca nenhum arquivo de
  trip/histórico; `getAccount`/`findAccountProfileById` só é chamado em UM lugar (`GET /v1/auth/me`, atrás de
  `requireAccount` — dono vendo a si mesmo, nunca outra conta). `docs/contrato-identidade-apps.md` reafirma a
  conferência por escrito.
- Sem PII em log: `grep` nos arquivos tocados não acha `email`/`phone` em nenhuma chamada `request.log.*`.

**Ambiente usado (sem tocar em nada do Vega/Lyra em voo):** cluster Postgres pré-existente em
`scratchpad/pg5490/data` (porta 5490, bate com `apps/api/.env` que já apontava pra lá) — só religuei, não criei
nem apaguei. Vite do admin: instância AD-HOC minha em porta 8213 (`VITE_API_MODE=mock`, sem tocar
`apps/admin/.env.local` que o Vega usa com `http`/3101) — matei o processo ao terminar.

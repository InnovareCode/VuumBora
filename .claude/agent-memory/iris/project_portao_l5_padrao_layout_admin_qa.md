---
name: project-portao-l5-padrao-layout-admin-qa
description: QA formal (fase L5) do padrao-layout-admin.md aplicado em dfa0352 — APROVADO, com API real + financeiro real forcando o 403
metadata:
  type: project
---

Portão formal do `docs/padrao-layout-admin.md` (§2/§3/§6), já commitado em `dfa0352`. **APROVADO**, com os
três pontos que o Atlas pediu para JULGAR (não só medir) resolvidos com evidência real, não lida:

**Ambiente usado (não toquei no do Vega/Lyra em voo):** Postgres 18 isolado em `.scratch-iris-pg` (porta 5491,
apagado ao fim), migrações aplicadas do zero, API real (`tsx src/server.ts`, porta 3199, segredos
`ADMIN_TOTP_ENCRYPTION_KEY`/`AUTH_JWT_SECRET`/`AUTH_PEPPER` gerados ad-hoc) e `vite` do admin em modo
`VITE_API_MODE=http` apontando pra ela (porta 4397). Dois admins seedados direto no banco (`dono`, `financeiro`)
com TOTP confirmado (mesmo segredo fixo dos testes da API, `Buffer.alloc(20,3)`) — login real passando por
senha + 2FA de verdade, sem mock e sem sessionStorage fabricado.

**1) Recuo do `h1` entre breakpoints:** medido com `getBoundingClientRect` nas 5 telas do tipo list/form à
esquerda, nos 5 tamanhos. Dentro de CADA breakpoint o `h1.x` é **idêntico bit a bit** nas 5 telas (368px
desktop, 80px tablet, 16px mobile) — o "título pulando de tela pra tela" que motivou o padrão está
corrigido. O `h1.x` MUDA entre breakpoints porque o selo do ícone (`sm:flex`, 44+12=56px) some abaixo de
640px — mas isto é **comportamento do `PageHeader` anterior a esta entrega** (confirmado comparando contra
`f4aece3`, o commit anterior: a classe `sm:flex` já existia, o diff de `dfa0352` só acrescentou a prop
`badge`). Veredito: não é defeito desta entrega, é uma decisão de produto já documentada em comentário
("o ícone já aparece no menu/gaveta") e uniforme em toda tela da casca — mas é visível o suficiente para
merecer registro explícito como pendência de produto (ver PENDÊNCIAS no handoff), não decisão unilateral
minha.

**2) Tela de E-mail (form, 768):** renderizei de VERDADE contra a API real — o `createMockEmailSettingsAdapter`
é honesto por desenho ("só funciona com a API real"), não um bug; não dava pra ver em modo mock mesmo. Com
API real e banco vazio, `GET /v1/admin/settings/email` responde `configured:false` e a tela mostra o
formulário inteiro. Grid 2 colunas confirmado via `getComputedStyle().gridTemplateColumns`: `"349px 349px"`
em 1440, `"325px 325px"` em 768, cai para 1 coluna (`"316px"`) em 390 — bate exatamente com `sm:grid-cols-2`.
Screenshot em `.saida/layout-admin/depois-email-form-1440.png` (e 768/390).

**3) `NoAccessPage` (403 real):** login como `financeiro` (sem `roles: ['dono']` em Usuários/E-mail) e visitei
`/users`. Confirmei DUAS vezes, não só a tela: (a) o backend real devolve 403 genuíno
(`{"code":"forbidden","message":"Seu papel não tem acesso a este recurso."}`) quando a página chama
`GET /v1/admin/users` com o cookie de sessão do financeiro — provado com `fetch` absoluto pro host da API
dentro da própria página (ver armadilha abaixo); (b) a tela `NoAccessPage` (width="focus", 448px) renderiza
CENTRADA dentro do `<main>` (centro do container bate com o centro do `<main>`,±0px) nos dois tamanhos
testados. Screenshot em `depois-no-access-1440.png`.

**Diálogos abertos e fechados de verdade (não só olhados):** `ApproveDialog`/`RejectDialog` no detalhe da
candidatura (Escape fecha os dois), `CreateUserDialog` e `ChangeRoleDialog` em Usuários (Escape fecha os
dois). Todos renderizam dentro do `Page` novo sem quebrar o quadro.

**Ritmo vertical (§3) medido, não só lido:** em `/users`, `margin-bottom` do cabeçalho = 32px (≥640) / 24px
(<640); da barra de ferramentas = 16px nos dois; `gap` do corpo (seção→seção) = 24px (≥640) / 20px (<640).
Bate com a tabela da spec, token por token.

**Aceite §7 (grep) confirmado:** zero `mx-auto max-w-` em `src/pages`, zero `className="mb-` em `PageHeader`,
zero `.module.css` em `src/pages`.

Ver [[feedback-fetch-relativo-finge-200-no-vite-spa]] para a armadilha que quase virou um falso achado de
segurança nesta sessão.

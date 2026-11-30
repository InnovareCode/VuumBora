---
name: feedback_criar_admin_bloqueado_para_lyra
description: scripts/create-admin.mjs (ou qualquer jeito de criar credencial de admin real, mesmo em banco descartável) é bloqueado pro meu modo automático — não adianta tentar de novo nem contornar via SQL direto.
metadata:
  type: feedback
---

`apps/api/scripts/create-admin.mjs` é recusado pelo classificador de modo
automático (razão "Unauthorized Access"), com `--password=` no argv ou senha
via stdin. Confirmado de novo em 22/11/2026, tentando contra um Postgres
**descartável** que eu mesma subiria só pra teste (nunca cheguei a subir,
porque antes de montar a infra percebi que a trava não é sobre QUAL banco é
— é sobre a AÇÃO (eu, Lyra, criando uma credencial de admin) estar fora do
que meu papel pode fazer sozinha, independente de ser produção, dev
compartilhado ou um banco que eu mesma criei e vou apagar.

**Por quê:** criar admin é a única porta de entrada de uma credencial que
abre acesso a dado pessoal de gente real (o próprio script diz isso no
cabeçalho) — decisão de segurança do projeto, não um acidente de
configuração.

**Como aplicar:** não tentar de novo com outra sintaxe, nem contornar
inserindo direto via `psql`/SQL cru (mesma ação, só por outro caminho — a
trava é sobre o QUÊ, não sobre COMO). Se uma tarefa precisa de uma sessão de
`dono` autenticada contra a API real: (1) pedir ao Atlas/Vega pra criar o
admin de teste (ela já fez isso numa rodada anterior, API local na porta
3101, `.env.local` de `apps/admin` já aponta pra lá — ver
[[project_admin_driver_application_decision]]), ou (2) medir o que der em
`VITE_API_MODE=mock` (sessão mock já nasce autenticada como `dono`, sem
nenhuma credencial real) e deixar claro no handoff que o caminho HTTP real
não foi exercitado — ver [[project_admin_users_roles_f07b]] pra um exemplo
de handoff feito assim.

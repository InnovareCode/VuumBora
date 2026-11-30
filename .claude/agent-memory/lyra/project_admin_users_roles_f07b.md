---
name: project_admin_users_roles_f07b
description: apps/admin — tela de Usuários e papéis (F07b, só dono), primeiro acesso (/activate) e validadores fail-closed em driverApplications/emailSettings/twoFactor. O que foi medido de verdade (mock) x só typecheck (API real).
metadata:
  type: project
---

F07b — UI sobre a API de `docs/contrato-admin-usuarios.md` (commit candidato
`e8d1a7c`, fatia/f07). Peças novas:

- `api/adminUsers.ts` — porta + adaptador HTTP + mock (`AdminUserPort`:
  list/create/deactivate/reactivate/changeRole/activate). `activate` é a
  ÚNICA chamada sem sessão (`/auth/activate`).
- `api/adminUserResponses.ts` — validador fail-closed no MESMO padrão privado
  e autocontido de `authResponses.ts` (cada arquivo define seus próprios
  `Parsed/ok/fail/isRecord/text`, sem módulo compartilhado — decisão
  deliberada para não arriscar tocar `authResponses.ts`, que já é sensível).
- **Mesmo padrão aplicado a `driverApplicationResponses.ts`,
  `emailSettingsResponses.ts`, `twoFactorResponses.ts`** — esses três
  adaptadores (`driverApplications.ts`, `emailSettings.ts`, `twoFactor.ts`)
  antes faziam `request<T>(...)` e confiavam cegamente no `json.data` como
  `T`; agora pedem `request<unknown>` e só viram tipo do app depois de passar
  pelo parser (senão `contract_mismatch`, mesmo texto de erro do `auth.ts`).
- `client.ts` ganhou DOIS mapeamentos novos que não existiam: **423
  `account_locked`** (a gestão de usuários usa 423, não 429, pro mesmo
  `ApiError.kind: 'account_locked'` do login) e **400
  `activation_token_invalid`** (kind novo em `result.ts` — não reaproveitei
  `conflict`/`unknown` porque é sempre a MESMA resposta pras 4 causas
  diferentes, igual ao texto do contrato).
- `components/users/`: `ActorPasswordFields` (campos+botões, SEM `<Dialog>`
  — existe pra `ChangeRoleDialog` poder botar o seletor de papel acima, no
  MESMO diálogo) e `ActorPasswordDialog` (`<Dialog>` + aquele, pra quem não
  precisa de outro campo — `ToggleActiveDialog` usa assim). `requireCode` é
  prop explícita, não embutida — `lib/permissions.ts` →
  `roleRequiresSecondFactorGate(role)` espelha `roleRequiresTwoFactor` do
  servidor (dono/financeiro). `CreateUserDialog` não reaproveita esses dois
  porque tem campos a mais (nome/e-mail/papel) — é form próprio.
- `ActivationTokenPanel` — token de ativação aparece UMA vez, aviso
  "copie agora" explícito (mesmo padrão do `RecoveryCodesPanel`, mas sem
  checkbox de confirmação: aqui não existe "usar por engano" um token que só
  o dono vê).
- `pages/ActivateAccountPage.tsx` (rota pública `/activate`, fora de
  `RequireAuth`): e-mail+token+nova senha. Papel sensível
  (dono/financeiro) → a resposta já traz `enrollmentToken`; a tela
  então chama `useAuth().login()` AUTOMATICAMENTE com a senha recém-criada
  pra não pedir de novo, e se vier `enrollment_required` (sempre vem, contra
  a API real — `/auth/activate` nunca emite sessão) segue direto pro
  `EnrollmentStep` com `initialEnrollmentToken` (prop nova, aditiva, pula o
  campo "digite o código de ativação"). **Armadilha achada testando**:
  chamar `useAuth().login()` não é um "dry-run" — se o resultado for
  `authenticated` ele MUTA o estado global na hora (seta `signedIn`) antes
  de eu decidir o que fazer com o retorno. Contra o mock isso dispara
  sempre (mock nunca simula 2FA, sempre devolve `authenticated`) e a pessoa
  pula direto pro app sem passar pela minha tela — **não é bug**: contra a
  API real é logicamente impossível (quem acabou de ativar um papel que
  exige 2FA e ainda não tem, login SEMPRE devolve `enrollment_required`,
  nunca `authenticated`), mas fica registrado porque é o tipo de coisa que
  um teste ingênuo em mock reportaria como "quebrado" sem ser.
- `EnrollmentStep.tsx` ganhou prop opcional `initialEnrollmentToken` —
  aditiva, com fase inicial que já chama `start()` sem passar pela tela de
  "digite o código". Login normal (sem a prop) não muda em nada.

**O que foi MEDIDO de verdade (Playwright headless contra `vite` em modo
mock, `localhost:4310`, Chromium 1254 do cache de
`%LOCALAPPDATA%\ms-playwright` — ver [[feedback_medir_site_sem_browser_tool]]
pra achar/usar esse cache sem instalar nada):**
- Lista: filtro de papel, "ver desativados", paginação visível.
- Criar usuário: campo de código SOME/APARECE ao trocar o papel
  dono/financeiro↔normal; `email_taken` foca o campo certo (não testado
  contra erro real, só o fluxo feliz — mock não simula o 409).
- Painel do token de ativação: aviso, texto do código, botão copiar.
- Trocar papel: mesmo papel → só "Fechar" (sem reauth); papel novo
  dono/financeiro → campo de código aparece.
- Desativar → some da lista padrão → aparece com "Ver desativados" →
  Reativar sem pedir código (alvo não é dono).
- `/activate`: token errado → erro visível, não trava; token certo +
  papel SEM 2FA → fase "Conta ativada" com link pro login.
- Mobile 390px: tabela precisa de scroll horizontal — **mesmo padrão já
  existente em `DriverApplicationsListPage`** (medido: `scrollWidth 661 >
  clientWidth 358` nos dois), não é regressão nova.
- 19 casos de validador (todos os `parse*Response` novos) rodados direto
  via `tsx` com fixtures representando contrato e contra-exemplos — todos
  passaram (script descartado depois, não é teste permanente do projeto).
- `npm run build` real (com `.env.local` em `VITE_API_MODE=http`) passa —
  prova que o guard de "nunca builda em mock" não quebrou.

**O que NÃO foi provado (precisa da Vega/Íris com a API real
`e8d1a7c`/Postgres):**
- Qualquer chamada de rede real (a API não subiu nesta tarefa — sem
  Docker no ambiente, e `create-admin.mjs`/criar credencial real é bloqueio
  de permissão conhecido da Lyra, ver
  [[feedback_criar_admin_bloqueado_para_lyra]]). Os `423`/`400
  activation_token_invalid` novos em `client.ts`, os 6 `conflict.reason`
  (`email_taken`/`last_owner`/`concurrent_update`/`two_factor_not_enrolled`)
  e o fluxo `EnrollmentStep` com `initialEnrollmentToken` contra um desafio
  de verdade — tudo isso só foi lido/typecheck, nunca executado contra
  servidor real.
- Foco/teclado nos novos diálogos além do que o `Dialog`/`useFocusTrap`
  compartilhado já garante (não modifiquei esses dois arquivos).

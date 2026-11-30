---
name: project_passageiro_p13_email_telefone
description: P13 (passageiro) passou a mostrar e-mail/telefone reais de GET /me (AccountWithConsent) — onde cada campo mora (/perfil vs /perfil/dados), telefone null = "Não informado" (nunca "null"), e-mail verificado = sufixo "• Verificado". 30/11/2026.
metadata:
  type: project
---

**Gatilho:** Vega cresceu `IdentityClient.me()` para devolver `AccountWithConsent` (`email`,
`emailVerified`, `phone: string | null`, `consent`) em vez de `AccountSummary` (só
`id/publicId/fullName/accountType`). `apps/passenger/src/identity/useAccountSummary.ts` ainda
usava o tipo antigo com um comentário dizendo que e-mail/telefone "não existem na resposta real"
— ficou obsoleto. Troquei o tipo do hook para `AccountWithConsent` e apaguei o comentário.

**Onde cada campo aparece (ficha P13 §2.1, não inventado):**
- `/perfil` (`apps/passenger/app/(app)/perfil.tsx`): UMA linha só sob o nome — telefone quando a
  pessoa informou (opcional, D-05) `??` e-mail quando não há telefone. Nunca as duas juntas ali
  (não há espaço na prancha). Troquei o que ANTES mostrava "ID público" nessa linha (resquício de
  quando o contrato não tinha e-mail/telefone) pelo par `phone ?? email`.
- `/perfil/dados` (`apps/passenger/app/(app)/perfil/dados.tsx`, "Meus dados"): o conjunto
  completo, uma `ListRow` por campo — Nome completo, E-mail, Telefone, ID público.

**Telefone ausente é estado legítimo (D-05, opcional), não erro:** `phone: null` nunca é
renderizado como a string `"null"` nem deixado como linha sem valor (`ListRow` omite o `value`
quando `undefined`, mas não quando é a string `"Não informado"`) — usei
`state.account.phone ?? 'Não informado'` no `value` da `ListRow` "Telefone". Sem componente novo,
sem tocar `packages/ui` (fora de escopo: a tarefa pedia ficar em `apps/passenger`).

**E-mail verificado:** não existe prop de "badge" na `ListRow` (só `label`/`value` string) — em
vez de inventar um componente, concatenei no próprio `value`: `` `${email} • Verificado` `` só
quando `emailVerified` é `true` (nada extra quando `false` — não é erro, só não decorado). O "•"
como separador de metadado inline já é padrão no app (`DriverInfoCard`, mock de histórico de
corrida). **Não inventei selo de telefone verificado** (não existe no contrato, pedido explícito).

**Prova (medido, não deduzido):** script Playwright ad-hoc (reaproveitando
`tools/qualidade-tela/lib/{browsers,dev-server}.mjs`, sem tocar a ferramenta) que registra uma
conta de prova pelo gancho `window.__vuumboraIdentity` (só existe em `__DEV__` web) com e sem
`phone`, verifica o e-mail (código fixo do mock `'123456'`), loga e navega por `pushState` +
`popstate` (nunca `page.goto` depois do login — zera a sessão em memória, ver
`[[feedback_bootstrap_sessao_mock_qualidade_tela]]`) até `/perfil` e `/perfil/dados`, lendo
`document.body.innerText`. Confirmado nos dois casos:
- sem telefone: `/perfil` mostra o e-mail; `/perfil/dados` mostra `"<email> • Verificado"` e
  `"Não informado"` na linha de telefone.
- com telefone (`+5511987654321`): `/perfil` mostra o telefone (não o e-mail); `/perfil/dados`
  mostra os dois campos corretos.
`npm run typecheck` (`tsc --noEmit`) do workspace `apps/passenger` limpo nas duas rodadas.

**Fora do escopo, não tocado:** `apps/api`, `packages/api-client` (trabalho do Vega, só consumi o
tipo já pronto), `apps/admin` (Íris validando em paralelo), `tsconfig` raiz (pedido explícito do
Atlas: não rodar typecheck na raiz enquanto a Íris testa admin+API na mesma árvore). Data de
nascimento continua fora de "Meus dados" — não está em `AccountWithConsent` (pendência à parte).

Relacionado: [[feedback_bootstrap_sessao_mock_qualidade_tela]], [[project_vuumbora_overview]].

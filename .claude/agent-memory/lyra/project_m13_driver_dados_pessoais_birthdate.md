---
name: project_m13_driver_dados_pessoais_birthdate
description: "apps/driver/app/(app)/perfil/dados.tsx" trocou mock por GET /v1/auth/me real (03/12/2026) — AccountWithConsent ganhou birthDate (faltava no api-client), reuso de formatCalendarDate e NetworkBanner/InlineAlert, 3 estados provados por captura.
metadata:
  type: project
---

**Gatilho:** `apps/api` ganhou `AccountProfile.birthDate` (`string | null`, `YYYY-MM-DD`) em
`GET /v1/auth/me` no commit 438c852 (03/12/2026), mas `packages/api-client`
(`AccountWithConsent`) nunca foi atualizado para expor o campo — igual ao gap que a P13 do
passageiro já tinha documentado como pendência (`[[project_passageiro_p13_email_telefone]]`).
Adicionei `birthDate: string | null` em `types.ts`, parse em `http-adapter.ts`
(`BIRTH_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/`, mesma regra de "ausente é inválido, não vira
null" que `phone` já seguia) e no `mock-adapter.ts` (`MockAccount.birthDate` guardado no
`register()`, devolvido em `me()`). Testes do pacote atualizados (`fake-identity-server.ts`
`ME_CONTACT` ganhou o campo; dois casos novos na tabela `badProfile` — ausente e formato
errado). **Isto afeta o passageiro também** (mesmo tipo compartilhado) — não toquei
`apps/passenger` (fora da zona), só confirmei `npm run typecheck` dele continua limpo.

**Tela:** trocou os 4 campos fixos (`DRIVER_NAME` etc. + `MockBadge`) por
`useAccountSummary()` (novo hook, `apps/driver/src/identity/useAccountSummary.ts`, cópia fiel
do hook do passageiro — mesmo contrato `{status: loading|error|ready}`, sem cache entre telas).
3 estados: `LoadingSkeleton` (`lines={4}`, uma por campo — a prop funciona em qualquer
`variant`, não só `"line"`, apesar do comentário do componente sugerir o contrário), `InlineAlert`
tom `danger` + `SecondaryButton` "Tentar de novo" no erro, e `NetworkBanner` incondicional no
topo (ela mesma decide se aparece — é o padrão que `apps/driver/app/(app)/perfil.tsx` já usava).
Data de nascimento formatada com `formatCalendarDate` (`apps/driver/src/onboarding/
verificationModel.ts`, já existia para os documentos do cadastro — reusei em vez de duplicar);
`birthDate: null` e `fora do formato` viram "Não informado" (nunca a string crua nem uma data
inventada), mesmo padrão que a P13 já tinha para `phone`.

**Ficha M13 confirmada (`docs/fichas-de-tela/M13-perfil-e-documentos.md:56`):** só Nome, E-mail,
ID público e Data de nascimento — SEM telefone (diferente da P13 do passageiro, que mostra os
4 incluindo telefone). Não acrescentei telefone à tela por isso, mesmo ele vindo em `/me`.

**Provado (medido, não deduzido):** script Playwright ad-hoc reaproveitando
`tools/qualidade-tela/lib/{browsers,dev-server,abrir-tela}.mjs` (a ferramenta já bootstrapa
sessão mock sozinha desde a onda 2 — `abrirTela` chama `garantirSessaoEDestino`, não precisei
simular cadastro na mão; ver [[feedback_bootstrap_sessao_mock_qualidade_tela]]), porta isolada
(`QUALIDADE_TELA_PORTA_MOTORISTA`), 390×844. 3 capturas: dado real (nome/e-mail
verificado/ID/data todos do servidor fake-registrado), erro (sobrescrevi
`window.__vuumboraIdentity.me` para falhar, depois `pushState`+`popstate` até `/perfil/dados`)
e sem rede (`context.setOffline(true)` + dispatch do evento `offline` — mesma armadilha do
Chromium documentada em `NetworkBanner`/`useNetworkStatus`, já resolvida no DS). `npm run
typecheck` e `npm test` de `apps/driver` e `packages/api-client` verdes, lidos de arquivo
(nunca pipe).

Relacionado: [[project_passageiro_p13_email_telefone]], [[project_c10_driver_mock_http]],
[[feedback_bootstrap_sessao_mock_qualidade_tela]], [[feedback_medir_tela_protegida_via_hook_identidade]].

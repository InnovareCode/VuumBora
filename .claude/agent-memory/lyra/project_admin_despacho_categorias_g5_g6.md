---
name: project_admin_despacho_categorias_g5_g6
description: apps/admin — telas Despacho (G5) e Categorias (G6), fatia 1 da configuração de operação (04/12/2026). Rotas prontas desde 04/12, nenhuma tela usava antes.
metadata:
  type: project
---

Construí sobre `GET/POST /v1/admin/settings/dispatch/:city` e `GET /v1/admin/settings/categories` +
`POST /v1/admin/settings/categories/:slug` (`apps/api/src/routes/admin-operations-settings-route.ts` +
`services/admin-operations-settings-service.ts`) — rotas que já existiam prontas, só faltavam as telas.

**Padrão seguido**: espelho manual do contrato (mesmo motivo de [[project_admin_safety_alerts_sos_c15]]).
`DISPATCH_SETTINGS_ROLES`/`CATEGORY_READ_ROLES` são arrays PRÓPRIOS (não reexportam `ADMIN_TRIP_ROLES`),
porque `requireOperationsAccess` é um `preHandler` PRÓPRIO do arquivo de rota de configuração — mesmos
valores (`dono`/`operacao`) que `requireTripOpsAccess`, mas por COINCIDÊNCIA, não porque é a mesma função
(mesma distinção que o caso Documentos×Corridas já registrado).

**Peças**: `api/{dispatchSettingsTypes,dispatchSettingsResponses,dispatchSettings}.ts`,
`api/{categoryTypes,categoryResponses,category}.ts`, `hooks/{useDispatchSettings,useCategories}.ts`,
`pages/{DispatchSettingsPage,CategoriesPage}.tsx`, `components/dispatch/{NumberField,DispatchSettingsForm}.tsx`,
`components/categories/{EditCategoryDialog,ToggleCategoryDialog,GrantLegalClearanceDialog,InlineRejectionNotice}.tsx`,
`lib/categoryFeedback.ts`. Entraram no grupo "Operação" do nav (depois de Alertas de SOS), rotas lazy em
`App.tsx` (`/settings/dispatch`, `/settings/categories`).

**Decisões de produto não óbvias do contrato**:
- Despacho é uma cidade só hoje (`natal`, `apps/api/src/domain/driver-onboarding.ts::DRIVER_CITY_CODE`).
  A tela tem um campo de cidade (texto livre, padrão "natal") em vez de hardcode, para não precisar de
  tela nova quando houver a segunda — mas não há seletor/combo porque não há de onde listar cidades hoje.
- **Patch sempre PARCIAL**: as duas telas mandam só os campos que MUDARAM (diff contra o baseline), nunca
  o formulário inteiro — reduz a chance de disparar uma constraint cruzada por um campo que a pessoa nem
  tocou (ex. `search_timeout_seconds >= offer_ttl_seconds`).
- **Categorias — três graus de acesso na MESMA tela**: texto/ordem (dono+operacao, sem step-up);
  ligar/desligar (só dono; LIGAR exige step-up, DESLIGAR não — assimetria real do schema,
  `categoryPatchSchema.superRefine` só exige `stepUp` quando `isEnabled === true`); liberação jurídica
  D-08/D-09 (só dono, sempre step-up, definitiva — `legalClearedAt` não nulo esconde o botão "Liberar").
  A tela espelha isso escondendo os botões sensíveis para `operacao` (servidor é a proteção real).
- **Conflito de versão (`409 config_conflict`) tratado na tela, nunca sobrescrito calado**: cada mutação
  manda `expectedConfigVersion`; em conflito a tela mostra aviso e oferece "Recarregar" (Despacho) ou
  recarrega a lista inteira sozinha com aviso dispensável (Categorias — porque o conflito pode ser em
  QUALQUER linha, não só na que estava sendo editada).
- **Step-up reaproveitado**: `StepUpDialog` (o mesmo da tela E-mail) é usado DIRETO para "Ligar" e
  "Conceder liberação jurídica" — nenhum fluxo novo. Erros de NEGÓCIO do gatilho `ride_categories_guard`
  (`legal_clearance_pending`, `fare_missing`, `legal_clearance_immutable`, `legal_cleared_by_not_owner`)
  são traduzidos em `lib/categoryFeedback.ts::categoryRejectionMessage` e interceptados via `onRejected`
  do `StepUpDialog` — sem isso, cairiam no feedback genérico de 2FA (`twoFactorFeedback`), que não conhece
  essas razões e mostraria uma mensagem de conflito genérica.

**Modo mock**: `createMockDispatchSettingsAdapter`/`createMockCategoryAdapter` simulam as MESMAS regras do
gatilho que importam para a tela (liga sem liberação recusa, liberação já concedida é imutável,
`expectedConfigVersion` desatualizado dá `config_conflict`) — mas NÃO simulam `fare_missing` (não conhece
`fare_rule_versions`). Categorias seedadas = as cinco reais da migração 0026
(`vuumbora`/`conforto`/`motorista_mulher`/`pet`/`entrega`), as três últimas com `legalClearanceRequired: true`.

**Medido de verdade** (`playwright-core` 1.60 contra `vite --port 4512 --strictPort` em
`VITE_API_MODE=mock`, login mock `dono@vuumbora.com.br`/`senha1234` — o mock SEMPRE devolve papel `dono`,
`FAKE_USER` fixo em `auth.ts`, então não dá para capturar a visão de `operacao` pelo navegador, só pelos
testes `node --test`): 1440 e 390px das duas telas, sem overflow nem corte; diálogo "Ligar" (step-up) e
"Desligar" (confirmação simples, sem senha) capturados também.

`npm run typecheck -w @vuumbora/admin` e `npm test -w @vuumbora/admin` verdes (181 testes, 43 novos:
roles, 409 config_conflict, step-up ligar vs. sem step-up desligar, liberação jurídica imutável, papel
condicional por corpo). Build completo (`npm run build`) NÃO rodado nesta entrega (fora do critério pedido).

Armadilhas do harness de teste encontradas e corrigidas nesta sessão (ver memórias próprias):
[[bug_minidom_input_type_undefined_sem_prop_explicita]], [[bug_minidom_submit_button_nao_dispara_form_onsubmit]],
[[bug_alertdiv_dentro_de_p_do_stepupdialog_intro]].

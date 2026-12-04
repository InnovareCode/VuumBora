---
name: project_admin_integracoes_mapbox_storage_g3_g4
description: apps/admin — tela Integrações (G3 Mapbox + G4 armazenamento de documentos), fatia final da configuração de operação (03/12/2026). Terceira e última tela sobre `admin-operations-settings-route.ts`, depois de [[project_admin_despacho_categorias_g5_g6]].
metadata:
  type: project
---

Construí sobre `GET /v1/admin/settings` (visão agregada), `GET/POST /v1/admin/settings/geo`,
`GET/POST /v1/admin/settings/document-storage` e `POST .../geo/test` + `POST .../document-storage/test`
(`apps/api/src/routes/admin-operations-settings-route.ts` + `services/admin-operations-settings-service.ts`)
— rotas que já existiam prontas (entregues no mesmo commit que as telas de Despacho/Categorias).

**Peças**: `api/{integrationsTypes,integrationsResponses,integrations}.ts`, `hooks/useIntegrationsSettings.ts`,
`pages/IntegrationsSettingsPage.tsx`, `components/integrations/{SecretBadge,ConnectionTestPanel,
GeoSettingsForm,DocumentStorageSettingsForm,IntegrationsLatencyNotice}.tsx`. Nav: item "Integrações" no
grupo "Configurações" (depois de "E-mail"), rota `/settings/integrations`, ícone `Plug` (lucide-react).

**Decisão de leitura — visão agregada, não as duas rotas individuais**: a tela lê `GET /v1/admin/settings`
numa chamada só (o PRÓPRIO comentário do serviço na API diz que essa rota existe PARA esta tela), em vez de
duas chamadas a `/settings/geo` + `/settings/document-storage` como seria o padrão ingênuo. Chave ausente
no retorno (`geo`/`documentStorage` `undefined`, nunca `null`) = papel sem acesso àquela seção — NUNCA um
erro. A escrita (`POST`) e o teste de conexão continuam nas rotas individuais (a agregada é só leitura).

**`cacheTtlSeconds` nunca é campo editável**: a API SEMPRE recusa `> 0` com `422 geo_cache_locked` (licença
do Mapbox, §2.10.1 — proíbe guardar resultado de rota). Em vez de deixar a pessoa digitar e levar um 422
cru, o campo nem aparece como input — vira um aviso fixo explicando a licença. Resultado: o formulário
NUNCA manda `cacheTtlSeconds` no corpo, então o 422 na prática só é alcançável via teste direto da API/mock
(coberto em `test/integrations.test.ts` batendo o `client.ts` com um 422 fake).

**Step-up assimétrico entre as duas seções** (contrato, não escolha de UI): Mapbox só pede step-up quando o
TOKEN muda (os outros 13 campos numéricos e o perfil de rota não pedem); armazenamento pede SEMPRE, em
qualquer campo (até trocar só a região). `GeoSettingsForm` tem os dois caminhos (salvar direto / abrir
`StepUpDialog` condicionalmente); `DocumentStorageSettingsForm` só tem o caminho com diálogo.

**`ConnectionTestPanel` novo, reutilizável**: botão "Testar conexão" + o que PROVA / o que NÃO prova
sempre visível (não só depois do clique) — pedido explícito do Atlas, para um "verde" nunca sugerir mais do
que foi checado de verdade (Mapbox prova token aceito, não orçamento; armazenamento prova leitura, não
escrita). Mesmo limite de 10/hora e mesma UI de rate-limit de `TestEmailPanel` (`useCountdown`).

**Mock honesto**: `createMockIntegrationsAdapter` simula ESTADO de verdade (papel, `config_conflict`,
step-up ausente) no mesmo nível de `dispatchSettings.ts`/`category.ts` — mas os DOIS métodos de teste de
conexão (`testGeo`/`testDocumentStorage`) nunca fingem `reachable: true`; devolvem um aviso claro de que
rede/credencial real não existem em modo demonstração (mesma regra de honestidade por modo do `MockBadge`,
ver [[feedback_mockbadge_honestidade_por_modo]]). Seeds: token e chave secreta nascem `missing` (estado
realista de instalação nova), para a tela também mostrar o caminho vazio/"ausente" nas capturas.

**Três `ApiError.kind` novos, em `api/result.ts`/`api/client.ts` (compartilhados, não só desta tela)**:
`geo_cache_locked` (422), `settings_not_configured` (409, com `scope`+`missing`) e `settings_test_failed`
(422/502, com `scope`+`credential`+`reason`) — mapeados em `mapStatusToError` ANTES dos genéricos 409/422,
mesmo padrão de `smtp_host_blocked`/`email_not_configured`. `details.reason` é campo NOVO no tipo
`ErrorEnvelope.error.details` (só o teste de conexão usa; os campos SMTP continuam intocados).

**Medido de verdade** (`playwright-core` 1.56 — instalado à parte em pasta própria do scratchpad, não no
projeto — contra `chromium-1255` já em cache, `vite --mode mock --port 4521 --strictPort`, login mock
`dono@vuumbora.com.br`/qualquer senha 4+, que SEMPRE devolve papel `dono`): 1440/768/390px sem overflow
(script conferindo `getBoundingClientRect().right` de cada elemento contra a viewport). Fluxo interativo
também provado: token mal formado barra no CLIENTE sem abrir o diálogo (não gasta TOTP à toa); token válido
abre o `StepUpDialog`; completar o step-up salva e o selo muda para "Definido"; com o token salvo e nada
pendente, "Testar conexão" fica habilitado e mostra o aviso honesto de mock.

**Armadilha do Playwright encontrada aqui**: com o `StepUpDialog` aberto sobre o formulário do Mapbox, a
TELA DE FUNDO ainda tem um `<input type="password">` (o próprio campo do token) — `page.fill('input[type=
"password"]', …)` sem escopo preenche o campo ERRADO (o de trás, não o do diálogo) e o botão "Confirmar e
salvar" fica preso em `aria-disabled` para sempre (sem nenhuma mensagem de erro, porque o campo certo nunca
foi preenchido). Correção: escopar pelo `[role="dialog"]` antes de `fill`. Vale para QUALQUER diálogo que
sobreponha uma tela com campo de senha/token visível por baixo — não é exclusivo desta tela.

Relacionado: [[project_admin_despacho_categorias_g5_g6]] (mesmo arquivo de rota, padrão de
`expectedConfigVersion`/409 `config_conflict`), [[project_admin_email_stepup_csp_ui]] (`StepUpDialog`
original, `TestEmailPanel` de onde `ConnectionTestPanel` nasceu), [[project_admin_padrao_layout_l0_l4]]
(`Page width="form"`, gutter).

---
name: project-painel-configuracao-f3-agregado-teste-recarga
description: As 3 lacunas do F1/F2 fechadas em 04-05/12/2026 — GET /v1/admin/settings agregado, POST /settings/geo/test e /settings/document-storage/test, e recarregamento a quente de geo/armazenamento sem reiniciar a API. Ler antes de tocar settings/*, geo-route.ts, driver-route.ts, admin-document-review-route.ts ou lib/*-runtime.ts.
metadata:
  type: project
---

Continuação de [[project-painel-configuracao-f1-f2-despacho-categorias-geo-storage]] — fecha as 3 pendências
declaradas ali.

**1. `GET /v1/admin/settings`** — `getAggregatedSettingsForAdmin` (admin-operations-settings-service.ts): rota
aceita QUALQUER admin autenticado (`requireAdmin`), mas cada seção só entra no corpo se o papel passa na MESMA
regra da rota individual: `dispatch`+`categories` para `dono`/`operacao`; `geo`+`documentStorage` só `dono`.
Quem não pode ver uma seção não recebe a CHAVE (nunca `null`) — `financeiro`/`suporte`/`revisor_documentos`
recebem `{}`. `dispatch` hoje é só a cidade `GEO_CITY_CODE` ('natal') — mais de uma cidade é fatia futura.

**2. `/settings/geo/test` e `/settings/document-storage/test`** — só `dono`, sem step-up (é leitura+rede, não
escrita de segredo), 10 testes/hora (mesma receita de lock consultivo do SMTP, generalizada em
`reserveSettingsTestAttempt`). Testam a configuração JÁ SALVA (nunca um valor rascunho do corpo).
- Geo: `createMapboxProvider(...).reverse(DEFAULT_PROXIMITY)` com teto de 5s — NÃO passa pelo orçamento diário
  (`geo-budget.ts`, que é da rota pública). Prova: o token é aceito numa chamada real. NÃO prova: busca/cotação
  inteiras, nem que o orçamento configurado basta para o tráfego real.
- Storage: `storage.inspect('driver-docs/vuumbora-connection-test')` — 404 (chave não existe) é SUCESSO, prova
  que a credencial alcançou o bucket. **Armadilha que já me custou 2 rodadas de teste vermelho**: a chave de
  teste tem que casar `KEY_PATTERN` (`driver-docs/[A-Za-z0-9]...` — começa com alfanumérico, não `_`); usei
  `__connection_test__` primeiro e o `assertStorageKey` lançava `RangeError`, que meu `classifyStorageTestFailure`
  (corretamente) tratava como falha genérica de conexão — sintoma enganoso (parecia erro de rede/porta, era erro
  de validação de entrada). E: testar contra servidor HTTP local exige `forcePathStyle: true` (senão o SDK tenta
  resolver `bucket.127.0.0.1` como host).
- Injeção de `fetch` só para o teste do Mapbox: `BuildAppOptions.geoTestFetch` → `registerAdminOperationsSettingsRoutes(app, {geoTestFetch})`. Para o storage, nenhuma injeção de rede: um servidor HTTP local de verdade
  (mesma receita de `document-storage.test.ts`) — S3 não usa `fetch` global, usa o `requestHandler` do SDK.

**3. Recarregamento a quente (geo + armazenamento) — decisão tomada, não um limite declarado:**
`lib/geo-runtime.ts` e `lib/document-storage-runtime.ts`: cache-aside com TTL (15s, sem NOTIFY nesta rodada —
ver abaixo), replica-safe por desenho (cada processo consulta o PRÓPRIO cache, sem estado compartilhado). Em
`registerGeoRoutes`, isto significa reconstruir um "bundle" inteiro (provider+orçamento diário+os 3 grupos de
`AccountRateLimiter`) quando o `config_version` muda — efeito aceito: zera os contadores por conta (mesmo efeito
que já existe hoje a cada reinício do processo). `GET/POST /v1/driver/documents/*` e
`POST /v1/admin/document-reviews/:id/view-url` passaram a receber `documents: () => Promise<DocumentStorageSetup|null>`
(antes era valor fixo) — assinatura muda, mas só `app.ts` chama essas duas funções de registro, então nenhum
teste quebrou.

**O que ficou de fora, DECLARADO (não esquecido):**
- Sem LISTEN/NOTIFY: defasagem de até 15s (pior que os "até 30s" do documento, que contava NOTIFY como caminho
  rápido — aqui não tem NOTIFY nenhum). Aceitável porque nada aqui é dinheiro.
- O TRABALHADOR (`worker.ts#dispatchJobDepsFromEnv`, usado pela Matrix do despacho em `dispatch-job.ts`) **não**
  foi migrado para o runtime vivo — continua lendo o Mapbox do ambiente só no boot. Trocar o token pelo painel
  não vale para o despacho sem reiniciar o worker. Motivo: `DispatchJobDeps.matrix` é capturado estaticamente em
  `registry.register('dispatch', createDispatchJobHandler(deps))`; vivificar exigiria mudar a assinatura para
  `() => Promise<MatrixClientOptions|null>` e tocar os testes de `dispatch-job.ts`, fora do escopo desta rodada.
  Reaproveitável depois com a MESMA receita de `geo-runtime.ts` (ele já lê a tabela certa).
- `routesIpRateLimitMax` continua do ambiente (decisão do próprio documento de arquitetura — registrado no
  plugin do Fastify no boot, "pouco ganho" em tornar vivo).

**Testes:** `test/admin-operations-settings-route.test.ts` (+46, incluindo os 2 `/test`), `test/geo-runtime.test.ts`
e `test/document-storage-runtime.test.ts` (unitários, SEM HTTP — provam TTL, invalidação por `config_version`
mudar de referência de objeto, e resiliência a banco fora, com relógio falso em vez de `sleep`).

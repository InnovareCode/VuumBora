---
name: project-painel-configuracao-f1-f2-despacho-categorias-geo-storage
description: Rotas admin de configuração operacional (despacho, categorias, Mapbox, armazenamento de documentos) — F1/F2 de docs/arquitetura-configuracao-painel.md, 03/12/2026. Mapa de arquivos, contrato HTTP real, scope cuts deliberados e um achado de CHECK incompatível (quote_ttl_seconds). Ler antes de tocar settings/dispatch, settings/categories, settings/geo ou settings/document-storage.
metadata:
  type: project
---

**O que existe agora (backend only; `apps/admin`/`packages/api-client` ainda NÃO consomem isto):**

- `src/domain/step-up.ts` — `stepUpSchema`/`StepUpInput` extraídos de `domain/email-settings.ts` (reaproveitados,
  não duplicados) para os 4 domínios novos usarem o mesmo bloco `{password, code}`.
- `src/routes/admin-step-up-http.ts` — `sendStepUpFailure()` compartilhado (antes só existia dentro da rota de
  e-mail); mapeia `not_enrolled` para 409 e delega o resto a `sendFactorFailure` (admin-auth-http.ts).
- `src/domain/admin-operations-settings.ts` — zod puro das 4 configurações, faixas IDÊNTICAS aos CHECK do banco
  (0039/0040/0042/0043), com UMA exceção deliberada: `quoteTtlSeconds` vai só até 300, não 900 (ver achado abaixo).
- `src/repositories/ride-categories-admin-repository.ts` + `src/repositories/operations-settings-repository.ts`
  (geo + document-storage) — acesso a dados. Ver [[feedback-concorrencia-otimista-timestamp-sem-coluna-propria]]
  para o porquê de `ride_categories` calcular `configVersion` em vez de usar `updated_at` bruto.
- `src/lib/operations-settings-seed.ts` — semente ÚNICA do ambiente pros 2 singletons (geo/storage), chamada em
  `app.ts` só quando `options.geo`/`options.documents` NÃO são injetados (testes que injetam não passam por aqui,
  de propósito — ver comentário em `app.ts`).
- `src/services/admin-operations-settings-service.ts` — regra de negócio: step-up ANTES de qualquer escrita,
  `legalClearedBy` SEMPRE de `admin.id` (nunca do corpo — D-08/D-09), `cacheTtlSeconds > 0` travado (CP3) antes do
  step-up, `empty_patch` checado antes do step-up (evita `stepUp!` undefined quando o schema permite corpo vazio
  de sensível).
- `src/routes/admin-operations-settings-route.ts` — HTTP. Categorias tem `requireCategoryWriteAccess` próprio:
  `isEnabled`/`grantLegalClearance` no corpo exige `dono`, resto (texto/ordem) aceita `operacao` também.
- `test/admin-operations-settings-route.test.ts` — integração HTTP real, 27 testes, as 4 rotas + D-08/D-09 +
  concorrência + segredo nunca vazando + `encryption_unavailable`.

**Contrato real (difere da tabela §3.2 do doc em alguns pontos — avisar Nova/Lyra):**

- `GET/POST /v1/admin/settings/dispatch/:city` — dono+operacao, SEM step-up (como o doc previa).
- `GET /v1/admin/settings/categories` (lista) / `POST /v1/admin/settings/categories/:slug` — dono+operacao para
  texto/ordem; SÓ dono (com step-up) para `isEnabled` OU `grantLegalClearance`. `grantLegalClearance` exigir
  step-up é acréscimo MEU (o doc não lista essa linha explicitamente) — mesma severidade de "ligar categoria".
- `GET/POST /v1/admin/settings/geo` — SÓ dono (o doc também restringe a só dono). `cacheTtlSeconds > 0` SEMPRE
  422 `geo_cache_locked`, com ou sem step-up (CP3, travado até decisão de licença Mapbox).
- `GET/POST /v1/admin/settings/document-storage` — SÓ dono. **Desvio deliberado do doc:** o doc diz step-up "sim
  no POST com segredo" (implicando que trocar só endpoint/bucket sem a `secretAccessKey` não precisaria); eu fiz
  QUALQUER campo exigir step-up, porque trocar bucket/endpoint sem o segredo ainda redireciona para onde os
  documentos do motorista são lidos/gravados — risco equivalente. Avisar Órion para validar essa decisão.
- Erros padrão nas 4: `400 validation_failed{fields}`, `404 not_found`/`city_not_found`, `409 config_conflict`,
  `503 encryption_unavailable`. Categorias acrescenta `409` com `reason` em
  `legal_clearance_pending|fare_missing|legal_cleared_by_not_owner|legal_clearance_immutable|other`.

**NÃO implementado nesta rodada (pendência explícita, não esquecimento):**

- `GET /v1/admin/settings` (visão geral agregada, §3.2 do doc) — não pedido no briefing, não construí.
- `POST /settings/geo/test` e `POST /settings/document-storage/test` (conectividade, como o `/settings/email/test`
  do SMTP) — fora do escopo desta rodada.
- Hot-reload do Mapbox/S3 em runtime a partir do painel: hoje só o BOOT lê `geo_provider_settings`/
  `document_storage_settings` para semear (seed-once); o provider/client do Mapbox e do storage em si continuam
  construídos a partir do `env` no boot, não recarregando se o dono salvar um token novo pelo painel sem reiniciar
  o processo. `dispatch_settings` é diferente: já é lido do banco a cada operação (sem cache), então o painel
  É efetivo ali sem reinício.

**Achado (não bug meu, documentado para Cronos/Órion revisarem o CHECK):** `quote_ttl_seconds` em
`dispatch_settings` (0039) tem CHECK permitindo 60–900s, mas `fare_quotes_ttl` em `fare_quotes` (0026) exige
`expires_at <= created_at + interval '305 seconds'` — um admin salvando qualquer valor entre 306 e 900 quebraria
TODA cotação com 500 no primeiro `POST /v1/quotes`. Minha validação em `admin-operations-settings.ts` restringe a
faixa a 60–300 como defesa (comentário no topo do arquivo cita isto), mas o CHECK de 0039 em si continua
permissivo — alguém escrevendo direto no banco (ou uma migração futura que relaxe a validação da rota) ainda cai
na armadilha. Vale uma migração que aperte o CHECK de 0039 para 60–300, ou alargue o de 0026.

**Achado de ambiente de teste (não specific deste código, mas achado AQUI):** ver
[[feedback-teste-sem-aftereach-close-vaza-listen]] — `buildApp()` sem `app.close()` correspondente vaza conexão
LISTEN e trava a suíte silenciosamente minutos depois de imprimir os resultados.

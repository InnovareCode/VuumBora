# Arquitetura: configuração editável pelo painel admin (e o gateway no padrão Moda Shop)

Nova, 03/12/2026. **Documento de desenho, nada implementado.** Pedido do dono: toda a estrutura de
configuração da VuumBora passa a ser editável pelo painel, e a integração com gateway segue o padrão
do Moda Shop (`backend/src/lib/gateway-config.ts` e `backend/src/lib/pagamentos/`).

**Base, não padrão paralelo:** o precedente da VuumBora é a configuração SMTP —
`apps/api/src/routes/admin-email-settings-route.ts` (+ serviço), `apps/api/src/lib/secret-box.ts`
(AES-256-GCM, formato `v1.iv.tag.texto`, AAD), a chave `ADMIN_TOTP_ENCRYPTION_KEY`, a reautenticação
(`stepUp`: senha + TOTP do dono) e a migração `0017` (papel `vuumbora_api` sem DDL e só com o DML que o
código usa). Tudo aqui estende essas peças.

**Contexto declarado:** MVP numa cidade (Natal), uma instância de API + um trabalhador no Easypanel,
um dono que opera o painel, pré-lançamento. Por isso: nada de serviço de configuração separado, nada de
feature-flag SaaS, nada de cofre externo (Vault/KMS) agora — tabelas tipadas no mesmo Postgres, cache
em memória por processo e invalidação por `NOTIFY`. O que muda com escala está em §9.

---

## 0. Resumo em cinco linhas

1. **A fronteira é uma pergunta de ataque, não de conveniência:** fica no ambiente tudo o que é
   necessário antes do banco responder, tudo o que protege o próprio painel ou assina/cifra a
   identidade, e os sinalizadores de homologação. O resto (parâmetros de negócio, credenciais de
   integração de terceiros) vai para o painel.
2. **Tabelas tipadas por domínio, com CHECK no banco** — não uma tabela chave-valor genérica.
3. **O papel `vuumbora_api` ganha só UPDATE por coluna** nas tabelas de parâmetro (GRANT por coluna do
   Postgres), nunca DELETE/TRUNCATE; a linha é semeada pela migração, então nem INSERT ele precisa.
4. **Dinheiro é sempre fail-closed:** credencial ausente/ilegível, banco fora, ambiente `SANDBOX` numa
   instância de produção ⇒ 503, nunca "segue sem cobrar" nem "aprova sem conferir".
5. **Tudo que vem antes da escolha do gateway (P1) pode ser construído já**, com um adaptador `FAKE`:
   configuração, porta, registro, webhook idempotente e os testes de fail-closed.

---

## 1. Inventário: o que vai para o painel e o que não vai

### 1.1 A regra da fronteira (três perguntas, nesta ordem)

Para cada variável ou constante:

| # | Pergunta | Se SIM | Por quê |
|---|---|---|---|
| Q1 | É necessária **antes** de o banco responder (ou para chegar nele)? | Ambiente | O painel lê do banco. Guardar no banco o que leva ao banco é circular. |
| Q2 | Ela **protege o próprio painel, cifra ou assina** identidade/dinheiro do sistema? | Ambiente | Se estivesse no banco, (a) uma sessão de dono roubada afrouxaria a defesa que deveria detê-la, e (b) quem conseguir SQL com a credencial da API — exatamente o atacante que a 0017 contém — passaria a forjar token, cotação ou sessão. A chave não mora ao lado do cofre. |
| Q3 | É um **sinalizador que só pode existir em homologação**? | Ambiente, forçado a `false` em produção | `homologation-flags.ts` existe porque um `true` colado por engano deu corrida grátis. Botão no painel seria esse mesmo erro a um clique. |
| — | Nenhuma das três | **Painel** | É parâmetro de negócio ou credencial de terceiro: o dono precisa mudar sem deploy. |

### 1.2 Ficam no AMBIENTE (com o motivo)

| Variável | Pergunta | Motivo concreto |
|---|---|---|
| `DATABASE_URL`, `MIGRATION_DATABASE_URL` | Q1 | DSN do banco: o painel depende dele. |
| `RUN_MIGRATIONS_ON_BOOT`, `CREATE_DATABASE_IF_MISSING`, `DB_BOOT_WAIT_SECONDS`, `REQUIRE_SECRETS`, `PORT`, `NODE_ENV`, `LOG_LEVEL`, `HEALTHZ_CACHE_SECONDS` | Q1 | Decididos no boot, antes da primeira consulta. `NODE_ENV` ainda é a âncora do "isto é produção" que os outros fail-closed consultam. |
| `ADMIN_TOTP_ENCRYPTION_KEY` (a chave de cifra de todos os segredos do painel) | Q2 | Se morasse no banco, todo segredo cifrado no banco estaria ao lado da chave que o abre. |
| `AUTH_PEPPER`, `AUTH_JWT_SECRET` | Q2 | Assinam token dos apps e HMAC de identificador. No banco, SQL da API = forjar sessão de qualquer passageiro. |
| `QUOTE_SIGNING_SECRET` | Q2 | Assina o preço da cotação (N9). No banco, SQL da API = cotação de R$ 0,01 válida. |
| `ALLOWED_ORIGINS`, `ADMIN_ALLOWED_ORIGINS`, `TRUST_PROXY` | Q2 | Perímetro. Uma sessão de dono roubada acrescentaria a origem do atacante ao CORS com credenciais do admin — o achado da Rodada 3 de volta, por botão. |
| `ADMIN_LOGIN_RATE_LIMIT_*`, `ADMIN_SESSION_TTL_HOURS`, `ADMIN_SESSION_ABSOLUTE_TTL_HOURS`, `ADMIN_TOTP_MAX_ATTEMPTS`, `ADMIN_TOTP_LOCK_MINUTES`, `ADMIN_LOGIN_CHALLENGE_TTL_MINUTES` | Q2 | **O painel não configura a própria defesa.** Uma sessão roubada estenderia o próprio prazo. |
| `AUTH_*` de atraso, cotas e bcrypt (`AUTH_LOGIN_DELAY_*`, `AUTH_REGISTER_*`, `AUTH_CODE_REQUEST_*`, `AUTH_BCRYPT_*`, teto global de e-mail) | Q2 | Defesa da identidade dos apps contra enumeração e força bruta. |
| `DOCUMENT_URL_TTL_SECONDS` | Q2 | Validade de URL assinada de documento pessoal (teto 300 s já no código). |
| `ALLOW_TEST_FARES`, `ALLOW_UNBILLED_TRIPS` | Q3 | Homologação apenas; `homologation-flags.ts` continua o ponto único. |
| `SMTP_ALLOW_INSECURE_DEV`, `DOCUMENT_STORAGE_DRIVER=local` + `_LOCAL_*`, `ENABLE_R0_WS_ECHO` | Q3 | Só desenvolvimento. |
| Limites por IP das rotas (`*_ROUTES_RATE_LIMIT_MAX`, `GLOBAL_RATE_LIMIT_MAX`, `WAITLIST_*`, `DRIVER_APPLICATION_*`) | Q2 (parcial) + custo | São registrados no `@fastify/rate-limit` no boot; torná-los vivos exige reescrever a integração com o plugin, para pouco ganho. Ficam no ambiente. **Revisitar** se o dono pedir (não é proibição de segurança, é custo/benefício). |
| `ADMIN_TOTP_ISSUER` | — | Cosmético, lido no enrolamento; não vale tela. |
| `LEGAL_DOCUMENTS_BASE_URL`, `LEGAL_CACHE_MAX_AGE_SECONDS` | Q2 (prova de consentimento) | O endereço compõe a prova do que a pessoa aceitou; a publicação de versão já é ato de operador (`npm run legal:publish`) por decisão anterior. Não mudar sem o advogado. |

Constantes de código que **ficam no código**, de propósito: arredondamento de privacidade
(`PICKUP_DISTANCE_ROUND_M`, `PICKUP_ETA_ROUND_S` — PP-12), `MINIMUM_AGE_YEARS` (legal),
`DOCUMENT_MAX_SIZE_BYTES`, limites de entrada (`MAX_QUERY_LENGTH`, `MAX_FIXES_PER_BATCH`...), fila
(`DEFAULT_MAX_ATTEMPTS`, backoff), `FALLBACK_DETOUR_FACTOR`. São invariantes de privacidade, de
proteção de entrada ou de engenharia — ninguém de negócio deveria precisar mexer, e um painel que
desligasse o arredondamento desligaria uma decisão de privacidade.

### 1.3 Vão para o PAINEL

| Grupo | Hoje | Onde passa a morar | Tem segredo? |
|---|---|---|---|
| **G1 Gateway de pagamento** (novo) | não existe | `payment_gateway_configs` + `payment_settings` (§2.3) | Sim |
| **G2 SMTP** | `email_settings` (0015) + fallback `SMTP_*` | sem mudança agora (§2.6) | Sim (já cifrado) |
| **G3 Mapbox** | `MAPBOX_SERVER_TOKEN`, `MAPBOX_TIMEOUT_MS`, `MAPBOX_DIRECTIONS_PROFILE`, `GEO_CACHE_TTL_SECONDS`, `GEO_DAILY_BUDGET_*`, `GEO_SEARCH_*`, `GEO_REVERSE_*`, `QUOTES_PER_*`, `QUOTE_SUPPLY_PROBE_PER_MINUTE`, `DISPATCH_MATRIX_TIMEOUT_MS`, `DISPATCH_MATRIX_PER_MINUTE` | `geo_provider_settings` (§2.4) | Sim (token) |
| **G4 Armazenamento de documentos (S3/Magalu)** | `DOCUMENT_STORAGE_S3_*` | `document_storage_settings` (§2.4) | Sim (chave de acesso) |
| **G5 Despacho** | `dispatch_settings` (0027/0034/0035), só leitura para a API; constantes `FAVORITE_MAX_ETA_S`, `FAVORITE_MAX_MULTIPLE_OF_NEAREST`, `MISSED_OFFERS_THRESHOLD`, `CANDIDATE_LIMIT` | mesma tabela, colunas novas + GRANT por coluna (§2.2) | Não |
| **G6 Categorias** | `ride_categories` (0026), só leitura para a API | mesma tabela, GRANT por coluna (§2.2) | Não |
| **G7 Tarifa** | `fare_rule_versions/rates` (0026), já gravável pela API; rota admin do contrato K0 **ainda não implementada** | sem mudança de modelo; falta a rota | Não |
| **G8 Comissão e taxa de cancelamento** (decisões 3 e 15) | não existe | `platform_fee_versions/rates` versionadas como a tarifa (§2.5) | Não |
| **G9 Cotação** | `QUOTE_TTL_SECONDS` (código) | `dispatch_settings.quote_ttl_seconds` (é por cidade, como o resto) | Não |

Fica **fora do painel nesta onda** (exige desenho próprio, não é "editar um número"):
`service_areas` e `curated_places` (edição de polígono e de lugar curado) — continuam com o operador.

---

## 2. Modelo de dados e migrações (a partir de 0039)

### 2.1 Decisão: como guardar (3 opções)

| Opção | Prós | Contras |
|---|---|---|
| **A. Tabela chave-valor** (`system_settings(key, value jsonb)`) | Uma tabela, uma rota genérica, item novo sem migração | Tipo e faixa só no código: um JSON torto vira o padrão errado em silêncio (fail-open). Sem GRANT por item. Quem lê precisa saber o "default" — dois lugares de verdade. |
| **B. Tabelas tipadas por domínio** (o que já existe: `email_settings`, `dispatch_settings`) | CHECK no banco pega erro de digitação mesmo se o código falhar; GRANT por coluna; segue o precedente | Uma migração e uma rota por domínio |
| **C. Tipadas + uma tabela única de segredos** (`integration_secrets(domain, provider, env, field, enc)`) | Rotação de chave num lugar só | Separa o segredo do resto da configuração dele; a leitura precisa juntar duas tabelas; o AAD já dá o isolamento que a tabela única daria |

**Recomendação: B.** É o que a VuumBora já faz, e o banco recusar `offer_ttl_seconds = 0` vale mais do
que a conveniência de A. A rotação de chave de C se resolve sem C (§8, risco R3).

### 2.2 Parâmetros já no banco: só ganhar o direito de escrever (0039, 0040)

**0039_dispatch_settings_admin_editable.sql**
- `ADD COLUMN` com `DEFAULT` igual à constante de hoje (zero downtime, mesmo padrão de 0034/0035):
  `favorite_max_eta_s SMALLINT DEFAULT 600 CHECK 60..1800`, `favorite_max_multiple NUMERIC(3,1) DEFAULT 2 CHECK 1..5`,
  `missed_offers_threshold SMALLINT DEFAULT 2 CHECK 1..10`, `candidate_limit SMALLINT DEFAULT 10 CHECK 1..24`
  (24 = teto da Matrix, `MAX_DESTINATIONS`), `quote_ttl_seconds SMALLINT DEFAULT 300 CHECK 60..900`.
- `ADD COLUMN updated_by UUID NULL REFERENCES admin_users(id)`, `config_version BIGINT NOT NULL DEFAULT 1`
  (incrementado pelo gatilho de UPDATE; serve ao cache e à auditoria).
- Gatilho `AFTER UPDATE ... pg_notify('settings_changed', 'dispatch:' || city_code)` (padrão da 0032: payload
  só identificador).
- Privilégio: **`GRANT UPDATE (offer_ttl_seconds, search_timeout_seconds, initial_radius_km, max_radius_km,
  supply_high_min_drivers, supply_eta_range_width_s, supply_radius_km, favorite_max_eta_s,
  favorite_max_multiple, missed_offers_threshold, candidate_limit, quote_ttl_seconds, updated_by)
  ON dispatch_settings TO vuumbora_api`.** Nada de `city_code`, `created_at`; continua sem INSERT/DELETE/TRUNCATE
  (cidade nova é migração).
- **Isto muda conscientemente a 0027** ("só o operador escreve"). O comentário da migração tem de dizer que foi
  decisão do dono de 03/12/2026 e por que é aceitável: os CHECK seguram o pior valor possível
  (`supply_radius_km <= max_radius_km` já existe e continua valendo).

**0040_ride_categories_admin_editable.sql**
- `GRANT UPDATE (name, description, is_enabled, sort_order) ON ride_categories TO vuumbora_api`.
  `slug`, `kind`, `seats`, `carries_passenger` ficam de fora: mudam o significado da categoria no código
  (Entrega sem passageiro, modificador × nível) — categoria nova ou mudança estrutural é migração.
- Gatilho `BEFORE UPDATE`: recusa `is_enabled := TRUE` se a tarifa vigente da cidade não tiver linha para a
  categoria (hoje é regra escrita no comentário da 0026; passa a ser regra do banco).
- `NOTIFY settings_changed 'categories'`.

### 2.3 Gateway (0041) — o padrão Moda Shop em SQL da VuumBora

**0041_create_payment_gateway_settings.sql**

```
payment_gateway_configs                      -- uma linha por provedor; consulta SEMPRE por provider
  provider                 TEXT PRIMARY KEY  CHECK (provider ~ '^[A-Z][A-Z0-9_]{1,39}$')
                                             -- texto livre de propósito (gateway novo sem migração);
                                             -- o tipo fechado está no REGISTRO do código
  environment              TEXT NOT NULL DEFAULT 'SANDBOX' CHECK (environment IN ('SANDBOX','PRODUCTION'))
  prod_access_token_enc    TEXT NULL         -- secret-box v1; AAD amarra ao "slot" (§4.2)
  prod_webhook_secret_enc  TEXT NULL
  prod_public_key          TEXT NULL         -- pública por definição (vai ao app para tokenizar cartão)
  test_access_token_enc    TEXT NULL
  test_webhook_secret_enc  TEXT NULL
  test_public_key          TEXT NULL
  statement_descriptor     TEXT NULL         -- texto na fatura; NULL = padrão "VUUMBORA"; CHECK 1..13, A-Z0-9 espaço
  extra                    JSONB NOT NULL DEFAULT '{}'   -- só NÃO-segredo específico do fornecedor
                                             -- (ex.: client_id do OAuth do MP, id da conta Pagar.me);
                                             -- CHECK jsonb_typeof = 'object'
  updated_by               UUID NULL REFERENCES admin_users(id)
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
  config_version           BIGINT NOT NULL DEFAULT 1

payment_settings                             -- singleton (id = 1, CHECK), semeado pela migração
  id                       SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1)
  pix_provider             TEXT NOT NULL DEFAULT 'NONE'   -- 'NONE' = família desligada de propósito
  card_provider            TEXT NOT NULL DEFAULT 'NONE'
  updated_by, updated_at, config_version
```

Notas de desenho:
- **Linha por provedor, consulta por `provider`, nunca por `id`** — exatamente a lição do Moda Shop
  (singleton por `id` virou dor quando entrou o segundo provedor). Aqui nem existe `id` técnico.
- **Duas famílias com dono independente** (`pix_provider`, `card_provider`) desde o primeiro dia: o Moda Shop
  descobriu tarde que Pix e cartão podem ter fornecedores diferentes. `'NONE'` é escolha comercial legítima
  (equivalente ao `SEM_PROVEDOR`), e cai no fail-closed sozinho porque não bate com nenhum adaptador.
- **Sem `enabled` separado:** "cobrança ligada" = a família ter provedor ≠ `'NONE'`. Um booleano a mais seria
  um segundo lugar de decisão que pode divergir.
- **Sem seed de variável de ambiente.** O Moda Shop lê a env uma vez porque já cobrava antes da tabela
  existir; a VuumBora nunca cobrou. Então **não existe `PAYMENT_*` no ambiente**, nem no bootstrap: uma
  fonte só desde o início. (Mapbox e S3, que já vivem no ambiente, usam o seed único — §2.4.)
- Privilégio: `payment_gateway_configs` → `SELECT, INSERT, UPDATE` (o provedor nasce quando o dono o
  configura pela primeira vez); `payment_settings` → `SELECT, UPDATE`. **`REVOKE DELETE, TRUNCATE` nos dois.**
  "Remover segredo" é `UPDATE ... SET x_enc = NULL`, auditado.
- `NOTIFY settings_changed 'payment'` em gatilho das duas.

**Fora desta migração, mas no mesmo desenho** (entra quando P1 for decidido, §5 fase F5):

```
driver_payment_accounts                      -- o motorista como recebedor (M3)
  driver_account_id   UUID  REFERENCES accounts(id)
  provider            TEXT
  environment         TEXT  CHECK (SANDBOX|PRODUCTION)
  external_account_id TEXT  NOT NULL          -- recipient_id (Pagar.me) ou user_id (MP)
  status              TEXT  CHECK (pending_kyc|active|suspended|revoked)
  oauth_access_token_enc  TEXT NULL           -- só MP 1:1; AAD = driver + provider + env + campo
  oauth_refresh_token_enc TEXT NULL
  oauth_expires_at    TIMESTAMPTZ NULL
  PRIMARY KEY (driver_account_id, provider, environment)
```
Se for Mercado Pago, **cada motorista tem um token** (o pagamento nasce na conta dele, OAuth) — segredo
por linha, com renovação (risco do §6 do doc de gateway). Se for Pagar.me, só um `recipient_id`, sem
segredo. A tabela aceita os dois; as colunas `oauth_*` ficam nulas no segundo caso.

### 2.4 Integrações que já existem no ambiente (0042, 0043)

**0042_create_geo_provider_settings.sql** — singleton semeado VAZIO pela migração:
`server_token_enc`, `timeout_ms CHECK 500..10000`, `directions_profile CHECK IN (...)`,
`cache_ttl_seconds CHECK 0..600 DEFAULT 0`, `daily_budget_{geocoding,searchbox,reverse,directions} CHECK >= 0`,
`search_per_minute/day`, `reverse_per_minute/day`, `quotes_per_minute/day`, `quote_supply_probe_per_minute`,
`matrix_timeout_ms CHECK 100..5000`, `matrix_per_minute`, `seeded_from_env_at TIMESTAMPTZ NULL`,
`updated_by`, `updated_at`, `config_version`.

**0043_create_document_storage_settings.sql** — singleton: `endpoint`, `region`, `bucket`,
`access_key_id`, `secret_access_key_enc`, `force_path_style`, `seeded_from_env_at`, auditoria.
(Driver `local` continua só no ambiente — Q3.)

**Seed único (semântica Moda Shop):** no boot, a API executa
`UPDATE geo_provider_settings SET ... , seeded_from_env_at = now() WHERE id = 1 AND seeded_from_env_at IS NULL`
com os valores do ambiente (cifrando o token). É atômico e acontece **uma vez**; depois, quem manda é o
painel e as variáveis passam a ser ignoradas (o boot loga `geo_settings_env_ignored` com o NOME das variáveis
ainda presentes, para o dono limpá-las no Easypanel). Placeholders do `.env.example` não semeiam
(lição `ENV_PLACEHOLDERS` do Moda Shop). Privilégio: `SELECT, UPDATE` — **sem INSERT**, porque a linha vem da
migração.

### 2.5 Comissão e taxa de cancelamento (0044)

**0044_create_platform_fee_versions.sql** — mesma forma da tarifa (`fare_rule_versions`), porque é dinheiro
e precisa responder "qual regra valia nesta corrida":
- `platform_fee_versions(id, city_code, created_by, idempotency_key, note, valid_from)` — rascunho →
  publicada (gatilho preenche `valid_from`) → imutável.
- `platform_fee_rates(version_id, category_slug, commission_bp INTEGER CHECK 0..5000, cancellation_fee_cents
  INTEGER CHECK 0..10000, ...)` — **comissão em pontos-base** (2.000 = 20%); o valor em centavos da corrida é
  calculado no servidor e gravado como centavos fixos no split (decisão D-03: nunca percentual do gateway).
- Privilégio igual à tarifa: versões `SELECT, INSERT, UPDATE` (gatilho limita a rascunho), valores `SELECT, INSERT`.
- A corrida passa a carimbar `platform_fee_version_id` (coluna em `trips`, migração do M6, não aqui).

Os **números** (cortes da faixa 20–25%, taxa de cancelamento) são do dono (decisões 3 e 15); a estrutura
não depende deles.

### 2.6 SMTP: não mexer agora, e por quê

`email_settings` usa outra semântica: coluna `NULL` cai para a variável `SMTP_*` **a cada envio**. Para
e-mail isso é aceitável (falhar em silêncio manda um e-mail a menos, não cobra ninguém) e está documentado em
`docs/contrato-admin-email.md`. **Para dinheiro, o fallback por chamada é proibido**: remover a credencial no
painel ressuscitaria a do ambiente sem ninguém ver. Alinhar o SMTP ao seed único é dívida consciente de
baixo risco (D2, §8), não pré-requisito.

### 2.7 Matriz do papel restrito (acrescentar a `test/runtime-role.test.ts`)

| Tabela | `vuumbora_api` pode | Não pode |
|---|---|---|
| `dispatch_settings` | SELECT; UPDATE **só nas colunas listadas** | INSERT, DELETE, TRUNCATE, UPDATE de `city_code` |
| `ride_categories` | SELECT; UPDATE (name, description, is_enabled, sort_order) | INSERT, DELETE, TRUNCATE, UPDATE de slug/kind/seats/carries_passenger |
| `payment_gateway_configs` | SELECT, INSERT, UPDATE | DELETE, TRUNCATE |
| `payment_settings` | SELECT, UPDATE | INSERT, DELETE, TRUNCATE |
| `geo_provider_settings`, `document_storage_settings` | SELECT, UPDATE | INSERT, DELETE, TRUNCATE |
| `platform_fee_versions` | SELECT, INSERT, UPDATE (gatilho: só rascunho) | DELETE, TRUNCATE |
| `platform_fee_rates` | SELECT, INSERT | UPDATE, DELETE, TRUNCATE |
| `driver_payment_accounts` (F5) | SELECT, INSERT, UPDATE | DELETE, TRUNCATE |

O teste da matriz precisa checar **privilégio por coluna** (`information_schema.column_privileges`), não só
por tabela — senão um `GRANT UPDATE ON dispatch_settings` inteiro passaria verde.

Todas as migrações seguem o molde da 0017: bloco `DO` que avisa (NOTICE) e segue se o papel não existir ou se
a credencial não for dona; reversão em `docs/sql/rollback/00NN_down.sql`.

---

## 3. Contrato das rotas admin de configuração

### 3.1 Convenções (herdadas, não inventadas)

- Prefixo `/v1/admin`, CORS do admin: **só GET e POST** — mutação é POST.
- Resposta `{ ok: true, data }` / `{ ok: false, error: { code, message, fields? } }`.
- Mutação: `requireAdminRole(...)` + `requireCsrfToken` + `adminRouteRateLimit()`.
- **Step-up** = bloco `stepUp: { password, code }` no corpo, mesma verificação e mesmos códigos de falha de
  `admin-email-settings-route.ts` (`password_invalid`, `invalid_second_factor`, `account_locked`, 409
  `two_factor_not_enrolled`). O serviço de step-up deve ser **extraído do serviço SMTP para um módulo comum**
  (hoje está dentro de `admin-email-settings-service.ts`) — refatoração sem mudança de comportamento, provada
  pelos testes que já existem.
- Atualização **parcial**: campo omitido = inalterado; segredo enviado como `""` = 400 (remover é rota própria).
- Toda resposta devolve `configVersion`; o POST aceita `expectedConfigVersion` opcional e responde **409
  `config_conflict`** se outra aba salvou antes (evita sobrescrever às cegas).
- Segredo **nunca** volta na resposta: o estado é `"set" | "missing" | "unreadable"` (`unreadable` = não
  decifra — chave trocada ou dado adulterado; a tela mostra "configure de novo").
- `503 encryption_unavailable` quando `ADMIN_TOTP_ENCRYPTION_KEY` falta e o pedido traz segredo (igual ao SMTP).

### 3.2 Quem pode e onde há step-up

| Rota | Papéis | Step-up | Auditoria (`admin_audit_log.action`) |
|---|---|---|---|
| `GET /settings` (visão geral: cada seção e seu estado) | dono, operacao, financeiro | — | — |
| `GET /settings/dispatch/:city` | dono, operacao | — | — |
| `POST /settings/dispatch/:city` | dono, operacao | **não** (parâmetro operacional, limitado por CHECK) | `dispatch_settings.updated` (before/after completos) |
| `GET /settings/categories` | dono, operacao | — | — |
| `POST /settings/categories/:slug` (texto, ordem) | dono, operacao | não | `ride_category.updated` |
| `POST /settings/categories/:slug` com `isEnabled` mudando | dono | **sim** (ligar categoria = ela passa a cotar e cobrar) | `ride_category.enabled` / `.disabled` |
| `GET /settings/geo` | dono | — | — |
| `POST /settings/geo` (limites, tempo, perfil) | dono | não | `geo_settings.updated` |
| `POST /settings/geo` com token **ou** `cacheTtlSeconds` > 0 | dono | **sim** (segredo; cache é questão contratual com a Mapbox, §2.10.1) | `geo_settings.updated` + `token: "definido"` |
| `POST /settings/geo/test` | dono | não | `geo_settings.test_requested` / `.test_result` (limite 10/h, como o SMTP) |
| `GET/POST /settings/document-storage` (+ `/test`) | dono | **sim** no POST com segredo | `document_storage_settings.*` |
| `GET /settings/payment` | dono, financeiro | — | — |
| `POST /settings/payment/providers/:provider` | dono | **sim, sempre** | `payment_gateway.updated` |
| `POST /settings/payment/providers/:provider/credentials/remove` | dono | **sim** | `payment_gateway.credential_removed` |
| `POST /settings/payment/providers/:provider/test` | dono | não | `payment_gateway.test_requested` / `.test_result` (10/h) |
| `POST /settings/payment/routing` (quem atende Pix e cartão) | dono | **sim** | `payment_routing.updated` |
| `POST /fare-tables` (contrato K0, falta implementar) | dono | **sim** (publicar preço) | `fare_rule_version.published` |
| `POST /settings/platform-fees` (criar e publicar versão) | dono | **sim** | `platform_fee_version.published` |

Regra geral: **step-up onde há segredo, dinheiro ou algo que passa a cobrar**; auditoria em **toda** escrita
(critério do M7 já exige: "toda ação de escrita tem teste que confere a linha no `audit_log`").
Auditoria de segredo leva só `"definido" | "removido"` — nunca o valor, nem hash, nem prefixo.

### 3.3 Formatos do gateway (o contrato que Vega e Lyra precisam)

`GET /v1/admin/settings/payment` → 200
```json
{ "ok": true, "data": {
  "routing": { "pix": "MERCADO_PAGO", "card": "NONE", "configVersion": 3 },
  "runtime": { "productionInstance": true, "billingAvailable": false,
               "reasons": ["pix:environment_is_sandbox_on_production_instance"] },
  "providers": [{
    "provider": "MERCADO_PAGO", "displayName": "Mercado Pago",
    "registered": true,                       // existe adaptador no código
    "serves": { "pix": true, "card": true },  // capacidades declaradas pelo adaptador
    "environment": "SANDBOX",
    "credentials": {
      "production": { "accessToken": "missing", "webhookSecret": "missing", "publicKey": null },
      "sandbox":    { "accessToken": "set",     "webhookSecret": "set",     "publicKey": "TEST-…" }
    },
    "statementDescriptor": null, "effectiveStatementDescriptor": "VUUMBORA",
    "webhookUrl": "https://api.vuumbora.com.br/v1/payments/webhooks/MERCADO_PAGO",
    "updatedAt": "…", "updatedBy": { "id": "…", "name": "…" }, "configVersion": 7
  }]
}}
```
`financeiro` recebe a mesma forma (estado, nunca valor — não há valor a vazar).

`POST /v1/admin/settings/payment/providers/:provider`
```json
{ "environment": "PRODUCTION",
  "statementDescriptor": "VUUMBORA",
  "credentials": { "production": { "accessToken": "…", "webhookSecret": "…", "publicKey": "…" } },
  "expectedConfigVersion": 7,
  "stepUp": { "password": "…", "code": "123456" } }
```
Erros: `404 provider_unknown` (sem adaptador registrado — não cria linha de provedor que o código não cobra),
`400 validation_failed`, `409 config_conflict`, `422 production_not_allowed_here` (instância de homologação ou
desenvolvimento escolhendo `PRODUCTION`), `503 encryption_unavailable`, falhas de step-up.

`POST /v1/admin/settings/payment/routing`
```json
{ "pix": "MERCADO_PAGO", "card": "NONE", "stepUp": { … } }
```
Erros: `409 provider_not_ready` com `details: { family, provider, missing: ["production.accessToken"] }` quando o
provedor não tem credencial legível no ambiente selecionado ou não atende a família. (Prende o "silêncio" no
painel: o dono descobre na hora de salvar, não o passageiro na hora de pagar.)

`POST .../:provider/test` → `200 { ok: true, data: { environment, accountLabel } }` ou
`502 gateway_check_failed { details: { failure: "credencial_invalida" | "indisponivel" | … } }`.
`accountLabel` é o que o fornecedor chama a conta (ex.: e-mail mascarado) — ajuda o dono a ver que colou o
token da conta certa.

Rota pública (M6, fora do admin): `POST /v1/payments/webhooks/:provider` — sem cookie, sem CORS, corpo bruto
preservado para a assinatura.

### 3.4 Porta e registro de gateway, mapeados para a VuumBora

Mesma arquitetura do Moda Shop, em `apps/api/src/payments/` (identificadores em inglês, como o resto da API;
comentários em português):

```
rotas/negócio (trips, ledger, webhook) → PORTA (port.ts) → ADAPTADOR (adapters/*) → rede
                                          registry.ts      fake.ts | mercado-pago/ | pagarme/
                                          vocabulary.ts
                                          gateway-config.ts (lê/cacheia/decifra a configuração)
```

| Moda Shop | VuumBora | Diferença que importa |
|---|---|---|
| `IdDoProvedor` | `ProviderId = 'MERCADO_PAGO' \| 'PAGARME' \| 'EFI' \| 'FAKE'` | Só entra no tipo quem tem adaptador escrito. |
| `ProvedorDePagamento` | `PaymentProvider` | Ganha **`recipients?`** (o motorista como recebedor) e **`settlements?`** (listar liquidação para conciliar). Moda Shop não tem split por vendedor; aqui todo pagamento tem dois donos. |
| `pix?` / `cartao?` | `pix?` / `card?` | Sub-objeto opcional = "atende nesta instalação". Mesmo raciocínio. |
| `IntencaoDeCartao` | `ChargeIntent { amountCents, platformFeeCents, driverRecipient, externalReference, idempotencyKey, payer, cardToken? }` | **`platformFeeCents` em centavos fixos calculados por nós** (D-03). O adaptador traduz para `application_fee` (MP) ou `flat` (Pagar.me). |
| `temCredencial()` × `podeCobrar()` | `hasCredential(env)` × família roteada | Desligar cobrança nova **não** impede estorno e consulta de pagamento já feito. |
| `interpretarNotificacao()` | `interpretNotification(raw)` | Devolve no máximo "olhe o pagamento X"; **nunca** a situação. Quem decide consulta o fornecedor com a nossa credencial e compara com o valor da corrida. |
| `estornar()` nunca lança | `refund()` nunca lança | Desfecho tipado: recusado × "não sei" (decide se pode tentar de novo). |
| `SituacaoDoPagamento` (7, com `desconhecida`) | `PaymentStatus`: `confirmed, pending, in_review, refused, refunded, cancelled, unknown` | `unknown` nunca confirma nada. Só `confirmed` autoriza baixar a corrida como paga. |
| `TipoDeFalhaDoGateway` | `GatewayFailureKind` (mesmas 7, a última = `unknown` cai no lado seguro) | — |
| `provedorParaCobrar(familia)` | `providerForCharge(family)` | Fail-closed: família `NONE`, provedor sem adaptador, sem credencial no ambiente selecionado, ou **`SANDBOX` em instância de produção** ⇒ `PaymentUnavailable` ⇒ 503. |
| `provedorDoPedido(pedido)` | `providerOfPayment(payment)` | Pelo **carimbo** (`provider` + `environment` gravados no pagamento), nunca pelo ativo. Sem fallback `PROVEDOR_PADRAO`: a VuumBora não tem passado sem carimbo. |
| `getActiveMpCredentials()` | `gatewayCredentials(provider, environment)` | Recebe o ambiente explicitamente: o webhook e o estorno usam o ambiente **do pagamento**, não o selecionado hoje. Trocar de SANDBOX para PRODUCTION não pode deixar órfão o estorno de uma corrida de teste. |

Regras da fronteira (verificáveis por teste de arquitetura, como `tests/pagamentos/arquitetura.test.ts`):
1. Nada fora de `payments/adapters/` importa SDK de fornecedor.
2. Nenhum `if (provider === 'X')` fora do registro.
3. O adaptador não conhece `trips`, ledger nem comissão: recebe centavos e referências, devolve situação.
4. Dinheiro na porta é **inteiro em centavos**, e o nome do campo diz (`amountCents`).

---

## 4. Leitura em tempo de execução

### 4.1 Cache e invalidação entre os dois processos

A API e o **trabalhador** (`worker.ts`, despacho e Matrix) são processos separados: o "invalida o cache no
PUT" do Moda Shop só alcança o processo que recebeu o PUT.
- Cada leitor mantém cache em memória com **TTL de 30 s** (rede de segurança).
- Os gatilhos fazem `pg_notify('settings_changed', '<domínio>[:chave]')`; os dois processos já têm
  conexão `LISTEN` (0032) e passam a ouvir também este canal, descartando a entrada do domínio.
- A rota que salvou invalida o próprio cache antes de responder (a requisição seguinte já vê o novo).
- Pior caso documentado: `NOTIFY` perdido (reconexão) ⇒ até 30 s de defasagem. Para **dinheiro** isso
  nunca abre nada: a defasagem só pode manter um estado que já era fail-closed ou já era válido.

### 4.2 Cifra

- Chave: `ADMIN_TOTP_ENCRYPTION_KEY` (a mesma do 2FA e do SMTP), via `secret-box.ts`. Não se cria chave nova.
- **AAD por slot**: `vb:payment:<PROVIDER>:<ENV>:<campo>`, `vb:geo:server_token`, `vb:storage:secret_access_key`,
  `vb:driver_payment:<driverId>:<PROVIDER>:<ENV>:<campo>`. Efeito: copiar o texto cifrado do sandbox para a
  coluna de produção (ou de um motorista para outro) **não decifra** — vira `unreadable`, que é ausente.
- Nunca logar valor de segredo; logs falam de presença, ambiente e provedor.

---

## 5. Plano faseado

Dependências: `F0 → F1 → F2`, `F0 → F3 → F4 → F5 → F6`. F2 e F3 podem andar em paralelo (zonas diferentes).

| Fase | O quê | Quem | Depende de | Precisa do P1? | Tamanho |
|---|---|---|---|---|---|
| **F0** | Este documento conferido; extrair o step-up do serviço SMTP para módulo comum (sem mudar comportamento); helper de auditoria que **mascara segredo por construção** (recebe o objeto e um conjunto de chaves secretas, nunca o valor) | Vega | — | Não | P |
| **F1** | 0039 + 0040; rotas de despacho e categorias; tela "Configurações › Despacho / Categorias" (padrão de layout `form` 768) | Cronos (SQL) → Vega → Lyra | F0 | Não | M |
| **F2** | 0042 + 0043; seed único do ambiente; rotas e telas de Mapbox e armazenamento, com `/test` | Cronos → Vega → Lyra | F0 | Não | M |
| **F3** | 0041; `payments/` com porta, vocabulário, registro, `gateway-config.ts`, **adaptador `FAKE`**; rotas admin de gateway e roteamento; tela "Pagamentos" | Cronos → Vega → Lyra | F0 | **Não** — é aqui que se adianta o máximo | M |
| **F4** | 0044 (comissão/cancelamento versionados) + rota `POST /fare-tables` do K0 (que ainda falta) + telas | Cronos → Vega → Lyra | F1 | Não (estrutura); **números** são das decisões 3, 7 e 15 | M |
| **F5** | Adaptador do gateway escolhido; `driver_payment_accounts`; onboarding do motorista como recebedor (OAuth MP ou conta bancária Pagar.me); `/test` real | Vega + Cronos | F3 + **P1** | **Sim** | G |
| **F6** | M6 propriamente: pagamento da corrida, ledger, webhook idempotente, conciliação das 200 corridas em sandbox | plano próprio do M6 | F4 + F5 + M5 | Sim | G |

**O que destrava o M6:** F3 (porta + configuração + fail-closed provados com o `FAKE`), F4 (a corrida sabe a
comissão vigente) e F5 (adaptador real + recebedor). F3 e F4 **não esperam o P1**; só F5 espera.
Com F3 pronto, a homologação já roda o fluxo de cobrança inteiro contra o `FAKE` — e a escolha do gateway
vira trocar um adaptador, não desenhar a cobrança.

---

## 6. O que fica fail-closed e como se prova

Cada linha é um teste que tem de existir (integração, com Postgres real — o local em
`C:/Program Files/PostgreSQL/18`, não só CI). Sem teste, a linha não conta como feita.

| # | Situação | Comportamento obrigatório | Como se prova |
|---|---|---|---|
| FC1 | Banco fora ao ler a configuração do gateway | `providerForCharge` ⇒ indisponível; `POST /v1/trips` com cobrança ⇒ 503 `payment_unavailable` | Pool que rejeita a consulta; asserção do 503 **e** de que nenhuma linha de pagamento foi criada |
| FC2 | Linha do provedor ausente | Idem FC1 | Banco limpo, roteamento apontando para provedor sem linha |
| FC3 | Segredo que não decifra (chave trocada; AAD de outro slot) | Tratado como ausente; `GET /settings/payment` mostra `unreadable`; cobrança 503 | Gravar ciphertext do sandbox na coluna de produção; e um com chave diferente |
| FC4 | `ADMIN_TOTP_ENCRYPTION_KEY` ausente | Leitura ⇒ todos `unreadable`; escrita de segredo ⇒ 503 `encryption_unavailable` | Config sem chave |
| FC5 | Instância de produção com ambiente `SANDBOX` | Cobrança 503; `runtime.billingAvailable=false` com motivo | `NODE_ENV=production` + config sandbox completa |
| FC6 | Instância não-produção pedindo `PRODUCTION` | 422 `production_not_allowed_here`, nada gravado | POST e conferência da linha antes/depois |
| FC7 | Família `NONE` ou provedor sem adaptador registrado | Cobrança 503 sem chamar adaptador | Espião no `FAKE` contando zero chamadas |
| FC8 | Valor estranho em `environment` (dado adulterado) | Lido como `SANDBOX` (nunca vira cobrar de verdade) e, em produção, cai em FC5 | `normalize` unitário + CHECK do banco recusa o UPDATE |
| FC9 | Webhook com assinatura inválida, ou de pagamento desconhecido | Recusado/ignorado e registrado; **nenhum** lançamento | 10 envios ⇒ 0 lançamentos; payload com status "aprovado" e assinatura errada ⇒ 0 |
| FC10 | Webhook válido dizendo "aprovado" | A situação **só** muda depois de consultar o fornecedor com a nossa credencial e o valor bater | `FAKE` responde "pendente" na consulta ⇒ continua pendente |
| FC11 | Estorno com cobrança nova desligada | Estorno **funciona** (usa o ambiente carimbado) | Roteamento `NONE` + estorno de pagamento existente |
| FC12 | Segredo em log ou auditoria | Nunca aparece | Teste grava segredo sentinela, varre `admin_audit_log` e a saída capturada do logger: zero ocorrências (nem prefixo) |
| FC13 | Papel restrito tenta escrever fora da matriz | `permission denied` | `runtime-role.test.ts` estendido com privilégio **por coluna** e tentativa real de `DELETE`/`TRUNCATE`/UPDATE de coluna proibida |
| FC14 | Mapbox/armazenamento sem configuração legível | 503 `geo_unavailable` / `unavailable` (comportamento de hoje preservado depois da troca de fonte) | Testes existentes de geo/documento rodando com a linha vazia |
| FC15 | Seed do ambiente roda duas vezes (dois boots) | Só o primeiro grava | Boot duplo; `seeded_from_env_at` inalterado e valor do painel preservado |
| FC16 | Ligar categoria sem tarifa vigente para ela | Recusado pelo gatilho | UPDATE direto como `vuumbora_api` |

**Mutantes que a Íris deve tentar matar** (prova de que o teste testa): trocar o `return null` do segredo
ilegível por `return ''`; remover a checagem de `SANDBOX` em produção; inverter o `normalize` do ambiente;
passar o ambiente selecionado em vez do carimbado no estorno. Cada um tem de quebrar pelo menos um teste.

---

## 7. Decisões que ficam com o dono

| # | Pergunta | Recomendação |
|---|---|---|
| CP1 | `operacao` pode editar despacho e categorias (sem ligar/desligar), ou só o `dono`? | Sim para `operacao` — é o papel que opera a cidade; ligar categoria segue só do dono, com step-up |
| CP2 | `financeiro` vê a tela de pagamentos (estado, nunca segredo)? | Sim, só leitura |
| CP3 | Mexer no cache da Mapbox pelo painel | Deixar o campo, travado em 0 com aviso, até a decisão de licença (M5-9/M5-10) |
| P1 | Gateway | Não bloqueia F0–F4 |

## 8. Riscos e dívidas conscientes

| # | Risco / dívida | Mitigação |
|---|---|---|
| R1 | Sessão de dono roubada = poder de trocar a credencial do gateway para a conta do atacante | Step-up (senha + TOTP) em toda escrita de gateway; e-mail de alerta ao dono a cada mudança (o SMTP já faz isso — mesmo mecanismo); `accountLabel` no `/test` |
| R2 | GRANT de UPDATE em `dispatch_settings`/`ride_categories` amplia o que SQL com a credencial da API consegue | GRANT por coluna, CHECK em todas, gatilho em `is_enabled`; o pior valor possível é limitado pelo banco |
| R3 | **Uma chave só** cifra 2FA, SMTP, gateway, Mapbox, S3 e (F5) token de cada motorista; trocá-la invalida tudo | Dívida D1: versão de chave no formato (`v2.<kid>.…`) e rotação com re-cifra, antes do lançamento público. Por ora: `unreadable` é fail-closed, então trocar a chave quebra para fechado, nunca para aberto |
| R4 | Token OAuth por motorista (se MP) vence e o motorista para de receber | Job de renovação + alerta; desenho em F5 |
| R5 | `NOTIFY` perdido ⇒ 30 s de defasagem | Aceito; nunca abre dinheiro (§4.1) |
| R6 | Painel virar o caminho para mudar preço sem trilha | Versões imutáveis + carimbo na corrida + auditoria com before/after |
| D2 | SMTP com semântica diferente (fallback por envio) | Alinhar ao seed único quando alguém mexer no SMTP de novo |

## 9. O que muda se a escala mudar

Várias instâncias da API: o `NOTIFY` já resolve a invalidação; os limites em memória (`geo-budget`, Matrix por
minuto) passam a valer por instância — mover para o banco ou Redis. Muitos segredos por motorista: considerar
KMS com chave por envelope. Nada disso é necessário para Natal no lançamento.

---

## Adendo do Atlas — 03/12/2026, decisão CP1a e o limite do gatilho

O dono decidiu que **ligar e desligar categoria fica no painel** (CP1a, contra a minha
recomendação). A proteção do D-08/D-09 mudou de camada em vez de desaparecer: a 0040 ganhou
`legal_clearance_required` nas três categorias bloqueadas, e ligar uma delas é recusado até existir
`legal_cleared_at`. A liberação é definitiva e o gatilho exige que `legal_cleared_by` aponte para um
admin de papel `dono` com acesso ativo — `42501`, com nome de restrição próprio.

**O limite, declarado em vez de escondido.** O banco não sabe quem está autenticado: ele consegue
provar que o id gravado **é** de um dono ativo, mas não que é o dono que está na sessão. É a mesma
limitação que `platform_fee_versions.created_by` já tem, e o projeto a aceitou ali.

**Por isso, obrigatório na rota (Vega):** `legal_cleared_by` vem **da sessão autenticada**, nunca do
corpo da requisição. Se a rota aceitar esse campo do cliente, um `operacao` que conheça o UUID de um
dono concede a liberação sozinho, e as duas camadas caem juntas. O teste de integração desta rota tem
de incluir: `operacao` mandando o id de um `dono` no corpo recebe 403, não 200.

**E a trava não é só para o lançamento.** Depois do parecer, o registro datado de quem liberou e
quando é o que diferencia "o dono liberou depois do parecer jurídico" de "alguém ligou e ninguém sabe
quando" — é prova, não burocracia.

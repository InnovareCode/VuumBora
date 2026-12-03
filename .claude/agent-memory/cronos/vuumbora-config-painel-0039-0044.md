---
name: vuumbora-config-painel-0039-0044
description: Migrações 0039-0044 (configuração editável pelo painel, docs/arquitetura-configuracao-painel.md) — GRANT UPDATE por coluna em dispatch_settings/ride_categories, novas tabelas de gateway/Mapbox/storage/comissão; o pitfall de REVOKE em nível de tabela apagar grant por coluna, e como provar GRANT por coluna via information_schema.column_privileges
metadata:
  type: project
---

0039-0044 (03/12/2026), a partir do desenho aprovado da Nova em `docs/arquitetura-configuracao-painel.md`.
Rollback em `docs/sql/rollback/00NN_down.sql` para cada uma. Próximo número: 0045.

**O que cada uma faz:**
- 0039: `dispatch_settings` ganha 6 colunas novas (favorite_max_eta_s/multiple, missed_offers_threshold,
  candidate_limit, quote_ttl_seconds, updated_by) + config_version; GRANT UPDATE **por coluna** (13 colunas
  exatas, nunca a tabela) para `vuumbora_api`. **Isto muda de propósito, conscientemente, a regra da 0027**
  ("só o operador escreve") — decisão do dono de 03/12/2026, citada no comentário da migração.
- 0040: `ride_categories` ganha GRANT UPDATE por coluna em (name, description, is_enabled, sort_order). O
  gatilho que recusa `is_enabled=true` sem tarifa vigente (`ride_categories_enabled_has_fare`) **já existia
  desde a 0026** — o documento da Nova descrevia como "hoje é regra de comentário", mas já era regra de
  banco; 0040 não precisou recriar nada, só abrir a escrita.
- 0041: `payment_gateway_configs` (uma linha por provedor, nunca singleton) + `payment_settings`
  (roteamento Pix/cartão, singleton). Segredo em coluna `*_enc`; `'NONE'` é valor comercial legítimo sem FK
  (fail-closed é o código não achar adaptador, não a ausência de linha).
- 0042/0043: `geo_provider_settings`/`document_storage_settings`, singletons semeados VAZIOS
  (`seeded_from_env_at IS NULL` = boot ainda não leu o ambiente); só UPDATE para a API, nunca INSERT (a
  linha é da migração).
- 0044: `platform_fee_versions`/`platform_fee_rates`, MESMA forma de `fare_rule_versions`/`fare_rule_rates`
  (0026): rascunho → publicada (valid_from pelo gatilho) → imutável, autor sempre `dono` ativo (sem exceção
  de "teste" como a tarifa tem). Views `platform_fee_version_periods`/`current_platform_fees` +
  `current_platform_fee_version(city)`, todas EXECUTE/SELECT só para `vuumbora_api`.

**Pitfall de Postgres (achado rodando mutação, não lendo doc): `REVOKE UPDATE ON tabela FROM role` (sem
lista de coluna) APAGA também os grants column-level da mesma role/privilégio, não só o eventual grant de
tabela inteira.** Ao testar manualmente "e se alguém der GRANT na tabela inteira por engano", um
`REVOKE UPDATE ON dispatch_settings FROM vuumbora_api` subsequente (pra desfazer a mutação) zerou os 13
grants por coluna da 0039 inteiros — tive que re-executar o `GRANT UPDATE (col-list) ...` manualmente
porque `schema_migrations` já marcava 0039 como aplicada e o runner não reaplica. Implicação para migração
futura: se precisar RETIRAR um grant de tabela inteira sem tocar nos grants por coluna que já existem,
`REVOKE` sem lista de coluna não serve — specifique as mesmas colunas, ou aceite que vai limpar tudo e
regrant depois. Os rollbacks 0039/0040 já fazem `REVOKE UPDATE (col-list) ...` (não a forma ampla), então
não têm esse problema.

**Por que `has_table_privilege(role, tabela, 'UPDATE')` NÃO serve para provar GRANT por coluna:** testei
no banco — com só `GRANT UPDATE (col) ON t TO role` (sem nenhum grant de tabela), `has_table_privilege`
continua `false`. Ou seja, o teste de matriz existente (`WRITES`, baseado em `has_table_privilege`) é
**cego** para grant por coluna: nem detecta a coluna liberada, nem detectaria um GRANT acidental na tabela
inteira sobrepondo um grant por coluna já lá (nesse caso ficaria `true`, mas sem dizer QUAIS colunas).
Por isso `runtime-role.test.ts` ganhou um teste dedicado contra `information_schema.column_privileges`
comparando o conjunto EXATO de colunas por tabela — provado por mutação: um `GRANT UPDATE ON
dispatch_settings` (tabela inteira) feito à mão faz esse teste falhar listando `city_code`, `created_at` e
`config_version` como colunas extras (achados reais, não hipotéticos).

**Prova empírica completa:** 6 migrações + 6 rollbacks aplicados e revertidos em ordem (44→38→44) sem erro
contra Postgres 18 local (`vuumbora_api_test`, porta 5490); `test/runtime-role.test.ts` com 18/18 passando
(matriz, coluna, denials, fluxos positivos de gateway/geo/storage/comissão); `test/migration-runner.test.ts`
("0026 EM DIANTE", que sobe/desce 3 réplicas simultâneas comparando snapshot do catálogo) também passou
cobrindo 0039-0044 automaticamente (ele generaliza para "tudo depois da 0025"). Mutante morto e
restaurado; estado final do banco compartilhado confirmado pristino (candidate_limit=10, sort_order
originais).

**Decisão de design própria (não estava no documento da Nova, mantive por consistência):** `bump_config_version()`
é uma função genérica (criada na 0039) reusada por 0041-0044 sem redefinir, igual ao padrão já usado para
`set_updated_at()`/`geo_fare_catalog_no_truncate()`. O rollback da 0039 só a derruba com CASCADE, assumindo
ordem reversa correta (0044→0039); se a ordem for descumprida, o CASCADE evita erro mas arrastaria os
triggers das migrações ainda não revertidas.

Ver [[vuumbora-nucleo-corrida]] (dispatch_settings nasceu na 0027) e [[vuumbora-geografia-e-preco]]
(fare_rule_versions/rates, a forma copiada pela 0044).

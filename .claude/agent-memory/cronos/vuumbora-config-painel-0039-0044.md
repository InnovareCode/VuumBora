---
name: vuumbora-config-painel-0039-0044
description: Migrações 0039-0044 (configuração editável pelo painel, docs/arquitetura-configuracao-painel.md) — GRANT UPDATE por coluna em dispatch_settings/ride_categories, novas tabelas de gateway/Mapbox/storage/comissão; D-08/D-09 saiu do privilégio e virou gatilho (legal_clearance_required); pitfalls de REVOKE apagando grant por coluna e de now() dentro de uma transação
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
- 0040: `ride_categories` ganha GRANT UPDATE por coluna em (name, description, is_enabled, sort_order,
  legal_cleared_at, legal_cleared_by). **`is_enabled` fica no GRANT** — o dono decidiu em 03/12/2026 que
  ligar/desligar categoria é do painel, revertendo uma orientação minha de tirar `is_enabled` do GRANT (ver
  "decisão revertida no meio da tarefa" abaixo). O gatilho que recusa `is_enabled=true` sem tarifa vigente
  (`ride_categories_enabled_has_fare`) já existia desde a 0026 e continua, intacto, como primeira checagem.
  Por cima dele, a 0040 ACRESCENTA (mesma função `ride_categories_guard()`, `CREATE OR REPLACE`) a proteção
  jurídica D-08/D-09: três colunas novas — `legal_clearance_required boolean NOT NULL DEFAULT false`,
  `legal_cleared_at timestamptz NULL`, `legal_cleared_by uuid NULL REFERENCES admin_users(id)` — semeadas
  `legal_clearance_required = true` para `motorista_mulher`, `pet`, `entrega`. Regras no gatilho:
  (a) `UPDATE ... SET is_enabled = true` numa categoria com `legal_clearance_required AND legal_cleared_at
  IS NULL` é recusado com `23514`/`ride_categories_legal_clearance_cleared`, acumulando com a checagem de
  tarifa (a de tarifa roda primeiro); (b) conceder a liberação (`legal_cleared_at`/`legal_cleared_by`) exige
  um admin `dono` ativo, checado NO GATILHO (mesmo padrão de `platform_fee_versions`), com `42501`/
  `ride_categories_legal_cleared_by_role` se não for; (c) liberação já concedida é definitiva — tentar
  mudar `legal_cleared_at`/`legal_cleared_by` de novo é recusado com `42501`, mesmo padrão de "só o dono,
  uma vez" das versões de tarifa/comissão.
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

**Decisão revertida no meio da tarefa (aprender com isso, não só registrar):** entreguei a 0040 com
`is_enabled` no GRANT; a suíte inteira (que eu não tinha rodado, só os arquivos que pensei estarem
afetados) pegou que isso derrubava a proteção D-08 em três lugares independentes (teste de integração,
teste do script de ativação, e o próprio script que o dono roda em produção). Corrigi tirando `is_enabled`
do GRANT — e minutos depois a orientação foi revogada: o dono decidiu, ao vivo, que queria ligar/desligar
categoria pelo painel mesmo. A proteção não podia simplesmente desaparecer, então migrou de camada
(privilégio → gatilho explícito com `legal_clearance_required`). Lição: quando a trava que o GRANT
impunha por acidente é também uma trava de negócio real (D-08/D-09), tirar a coluna do GRANT é o conserto
mais barato mas não é a única forma válida — perguntar "essa trava devia estar na coluna ou numa regra
explícita?" antes de escolher. Rodar a suíte INTEIRA antes de entregar (não só os arquivos que pareciam
tocados) teria achado isso na primeira rodada.

**Pitfall de `now()` dentro de uma única transação:** `now()` (= `CURRENT_TIMESTAMP`) devolve o MESMO
valor (hora de início da transação) em toda chamada dentro da mesma transação — não avança entre
statements sequenciais. Isso escondeu a checagem de definitividade do novo gatilho: um teste que dava
`UPDATE ... SET legal_cleared_at = now()` numa segunda tentativa, esperando `42501`, passava batido porque
o gatilho compara `NEW.legal_cleared_at IS DISTINCT FROM OLD.legal_cleared_at` e os dois `now()` eram
idênticos. Troquei para `clock_timestamp()` (hora real de parede, avança a cada chamada mesmo dentro da
transação) nesse teste específico. Vale para qualquer gatilho/teste que compare timestamps setados em
statements sequenciais da mesma transação — `now()` não serve para simular "tempo passou".

**Prova empírica completa (versão final, pós-reversão):** 6 migrações + 6 rollbacks aplicados e revertidos
em ordem sem erro contra Postgres 18 local (`vuumbora_api_test`); banco reconstruído do zero três vezes
nesta tarefa. Mutação obrigatória feita e provada: removi `AND NEW.legal_cleared_at IS NULL` do gatilho
`ride_categories_guard()` ao vivo via psql, 2 testes de `geo-fare-db.test.ts` morreram com a mensagem certa,
restaurei a função original via `CREATE OR REPLACE` e os testes voltaram a passar (atenção: reaplicar o
arquivo de migração inteiro para restaurar NÃO funciona se ele tiver um `ADD CONSTRAINT` sem
`IF NOT EXISTS` antes do `CREATE OR REPLACE FUNCTION` — o script aborta na constraint duplicada antes de
chegar na função; restaurar a função direto, isolada, é o caminho confiável). Suíte INTEIRA do
`apps/api` rodada do zero ao fim (não só os arquivos que pareciam tocados): `tests 922 / suites 237 /
pass 922 / fail 0 / cancelled 0 / skipped 0 / todo 0`, exit code `0` lido de arquivo
(`npm test > out.txt 2>&1; echo $? > exit.txt`, nunca por cano), incluindo o `posttest` de
route-coverage-gate (93 rotas, 96 chaves, zero dívida nova).

**Decisão de design própria (não estava no documento da Nova, mantive por consistência):** `bump_config_version()`
é uma função genérica (criada na 0039) reusada por 0041-0044 sem redefinir, igual ao padrão já usado para
`set_updated_at()`/`geo_fare_catalog_no_truncate()`. O rollback da 0039 só a derruba com CASCADE, assumindo
ordem reversa correta (0044→0039); se a ordem for descumprida, o CASCADE evita erro mas arrastaria os
triggers das migrações ainda não revertidas.

Ver [[vuumbora-nucleo-corrida]] (dispatch_settings nasceu na 0027) e [[vuumbora-geografia-e-preco]]
(fare_rule_versions/rates, a forma copiada pela 0044).

---
name: vuumbora-fix-0037-fare-quote-address
description: Migração 0037 — M5-5 (0031) só anonimizava trips, não fare_quotes; a cotação de qualquer corrida real (0030 a tirou da purga) guardava a MESMA coordenada exata para sempre. Corrigido estendendo anonymize_old_trip_addresses() (agora SECURITY DEFINER) + exceção estreita por FORMA no gatilho fare_quotes_guard()
metadata:
  type: project
---

0037_anonymize_fare_quote_addresses.sql (02/12/2026). Rollback em docs/sql/rollback/0037_down.sql. Próximo
número: 0038.

**O buraco (achado pelo Atlas, não por teste — nenhum teste cobria os dois lados juntos):** a 0031 (M5-5)
anonimiza origem/destino em `trips` 5 anos após as contas envolvidas serem excluídas. Mas `fare_quotes`
(0026) guarda a MESMA coordenada exata, e a 0030 tirou da purga de 30 dias justamente a cotação que uma
corrida referencia (para não violar `trips_fare_quote_id_fkey`). Resultado: a cotação de QUALQUER corrida
real nunca é purgada E nunca era anonimizada — o endereço somia de um lado e sobrava para sempre, com
coordenada exata, no outro. A decisão do dono (M5-5) não se cumpria de fato.

**Correção: estender `anonymize_old_trip_addresses()` (CREATE OR REPLACE, mesma migração nova) para também
anonimizar a `fare_quotes` da corrida, na MESMA rodada/critério** — nunca um segundo cálculo de "quem está
vencido" que poderia divergir do de `trips` no futuro. O `due` (array de `trips.id`, GREATEST dos dois
lados vencido) é calculado UMA vez; primeiro anonimiza `fare_quotes` (via `trips.fare_quote_id`, antes de
tocar `trips` — depois não dá mais pra achar o id pela FK com a mesma facilidade), depois `trips`.
`distance_m`/`duration_s` da cotação NÃO são tocados (outra frente, decisão do dono — ver M5-10 em
docs/decisoes-do-dono.md: esses campos nunca são purgados por existir a corrida, e são MESMO assunto do
contrato Mapbox, não de LGPD).

**A decisão pedida pelo Atlas (SECURITY DEFINER ou exceção estreita no gatilho?): AS DUAS, por motivos
diferentes — uma não substitui a outra.**
- `fare_quotes_guard()` (0026) recusa TODO `UPDATE` sem olhar pro conteúdo (`42501`, sempre) — e SECURITY
  DEFINER **não dispensa gatilho**: BEFORE UPDATE dispara pra QUALQUER UPDATE, inclusive o de uma função
  DEFINER, inclusive pro dono da credencial. Por isso a exceção no gatilho é OBRIGATÓRIA, não uma escolha.
  Ela é pela FORMA exata (linha ainda não tocada + as 6 colunas de endereço com o valor fixo da
  anonimização + TODAS as outras colunas — preço, assinatura, rota, versão, categoria, conta, criação,
  validade — iguais a antes), não por QUEM está rodando. Testado: um UPDATE que imita a forma mas
  "aproveita" pra mudar `price_cents` continua `42501`.
- A função ganhou `SECURITY DEFINER` (em vez de pedir `GRANT UPDATE` em `fare_quotes` pro `vuumbora_api`)
  porque é o MESMO caminho que `purge_fare_quotes`/`fare_quotes_purge_deleted_account` (0026/0030) já usam
  pra esta mesma tabela — zero GRANT nova, o privilégio mínimo da 0026 (API nunca escreve em `fare_quotes`
  depois do INSERT) fica estruturalmente intacto, não só "bloqueado por CHECK". Trade-off registrado: a
  parte da função que toca `trips` também passou a rodar como DEFINER (antes era INVOKER) — sem risco real
  aqui, porque a API já tinha UPDATE em `trips` desde a 0017 (DEFINER não abre nada que não existisse).

**Schema:** `fare_quotes.origin_lat/lng`/`destination_lat/lng` perdem NOT NULL (metadado); rótulos ficam
NOT NULL com texto genérico fixo (mesmo padrão de `trips`, 0031); `fare_quotes.address_anonymized_at`
(NULL até acontecer, definitivo depois — mesmo papel que em `trips`).

**Armadilha de sintaxe (SQL, não de modelagem):** `SELECT array_agg(t.id) ... ORDER BY <expr> LIMIT n`
direto NÃO funciona — com `array_agg` a query fica agregada e o Postgres exige que o `ORDER BY` apareça
DENTRO do agregado (`array_agg(x ORDER BY y)`) ou que a ordenação/limite venham de uma SUBQUERY não-agregada
por fora (`SELECT array_agg(id) FROM (SELECT ... ORDER BY ... LIMIT n) sub`). Pego na hora (42803) rodando
o teste, não só lendo — o `WITH due AS (...) UPDATE ... FROM due` da 0031 nunca teve esse problema porque
nunca agregava.

**Prova por mutação:** reaplicando a `fare_quotes_guard()` da forma ORIGINAL da 0026 (sem a exceção), a
própria `anonymize_old_trip_addresses()` (0037) falha com `42501` tentando anonimizar a cotação — prova que
a exceção no gatilho é indispensável, não defesa redundante. Reaplicando a função de verdade, suíte nova
volta a 6/6.

**Armadilha de AMBIENTE, não do schema (quase virou falso-negativo do meu próprio teste manual, não da
suíte real do projeto):** `test/activate-api-role.test.ts` tem uma regex `/postgres:\/\/\S+/` pra achar a
URL impressa pelo script — ela NÃO casa com `postgresql://` (falta o `ql`). Se você montar a `DATABASE_URL`
de teste com o esquema `postgresql://` (em vez de `postgres://`), esse teste quebra sozinho, sem relação
NENHUMA com qualquer migração — é só o esquema da URL que você escolheu pro ambiente local. Confirmado
rodando o mesmo teste com os dois esquemas. Suíte INTEIRA (`apps/api`, `npm run test`,
`--test-concurrency=1`, Postgres 18 local): 878/878, 0 falhas, com `DATABASE_URL="postgres://..."`.
`npm run check` na raiz: exit 0.

Ver [[vuumbora-fix-0030-purge-trip-fk]] (o gap que esta migração fecha) e
[[vuumbora-m5-5-anonimizacao-trips]] (0031, o critério `due`/GREATEST reusado aqui).

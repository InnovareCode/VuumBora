---
name: vuumbora-fix-0030-purge-trip-fk
description: Migração 0030 — bug real entre 0026 (purga de fare_quotes) e 0027 (trips referencia fare_quotes): corrigido com migração NOVA (CREATE OR REPLACE), nunca editando 0026/0027 já aplicadas
metadata:
  type: project
---

0030_fix_fare_quote_purge_trip_fk.sql (01/12/2026). Rollback em docs/sql/rollback/0030_down.sql. Próximo número: 0031.

**O bug (pego pelo CI, run 46721652608, commit e3347f5; reproduzido aqui por mutação):** `purge_fare_quotes()` e
`fare_quotes_purge_deleted_account()` (0026) foram escritas ANTES de `trips` existir (0027). `trips.fare_quote_id`
é NOT NULL REFERENCES fare_quotes(id), UNIQUE, sem ON DELETE — as duas funções continuavam tentando apagar
QUALQUER `fare_quotes` (da conta excluída, ou com 30+ dias), inclusive a que uma corrida referencia. Erro real:
23503 `trips_fare_quote_id_fkey` em `DELETE FROM fare_quotes`. Pegava `favorite-rating-safety-db.test.ts` (cria
corrida completed antes de `delete_account()`) e quebraria `quotes:purge` em produção assim que uma corrida real
passasse de 30 dias (sem teste cobrindo isso: `quote-purge.test.ts` nunca materializa cotação em corrida).

**Decisão (pedida explicitamente: anonimizar a cotação ou mudar a FK?): nem uma coisa nem outra — a cotação
SOBREVIVE enquanto a corrida existir, a FK fica como está.** Motivos, na ordem que pesaram:
1. `trips.fare_quote_id` é NOT NULL + UNIQUE: a corrida EXIGE essa linha. Apagá-la por baixo quebra a corrida
   (preço/assinatura ficam órfãos), não "minimiza" nada.
2. Precedente já estabelecido nesta base (0022): "exclusão é anonimização" — `delete_account()` troca os dados
   de IDENTIFICAÇÃO da conta por texto genérico, mas a CONTA e as CORRIDAS ficam (prova de aceite, disputa de
   cobrança). `trips` já guarda a MESMA PII da cotação (origin/destination label/lat/lng) e já sobrevive para
   sempre à exclusão da conta, sem gatilho de anonimização nenhum. Apagar a cotação enquanto a corrida com a
   MESMA PII fica não reduz exposição — só quebra a referência. Base legal: LGPD art. 16, II/III (obrigação
   legal / disputa de cobrança, CDC), não mais consentimento.
3. A cotação SEM corrida (carrinho abandonado) não tem essa base — continua apagada na hora (exclusão de conta)
   e aos 30 dias (purga geral). Só a referenciada por `trips` muda de comportamento.

**Pendência registrada, NÃO resolvida aqui (fora da zona desta correção):** `trips` não tem gatilho de
anonimização na exclusão da conta — a PII de origem/destino já vive para sempre lá, sem scrub. Se o jurídico
decidir que isso precisa anonimizar, é migração nova tocando `trips` (decidir o que sobra para disputa de
cobrança — provavelmente valor e data, não endereço).

**Como a correção foi feita (ponto que o Atlas pediu para registrar: toca migração JÁ EMPURRADA ou é nova?):**
MIGRAÇÃO NOVA (0030), `CREATE OR REPLACE FUNCTION` nas duas funções da 0026, mesma assinatura/SECURITY
DEFINER/search_path. NUNCA editei 0026 nem 0027 — são migrações já no main, já podem estar aplicadas em outro
ambiente; editar o conteúdo de um arquivo já registrado em `schema_migrations` não re-executa nada (o runner só
aplica o que ainda não está na tabela). O único caminho correto para corrigir uma função de migração antiga é
uma migração nova com `CREATE OR REPLACE`. Zero downtime (só função, nenhuma tabela reescrita).

**Prova por mutação (não só leitura):** reaplicando a função ORIGINAL da 0026 direto no banco, rodei
`favorite-rating-safety-db.test.ts` e reproduzi o erro EXATO do CI (23503, `trips_fare_quote_id_fkey`, mesma
linha 204). Reaplicando a 0030, o arquivo volta a passar (14/14). Depois, suíte INTEIRA (`npm test`, `apps/api`)
rodada por mim, banco Postgres real local: 783/783, 0 falhas.

**Armadilha de ambiente (não é bug de schema) encontrada no caminho:** ver nota em
[[vuumbora-identidade-e-auditoria]] sobre `initdb` sem `-E UTF8` virar SQL_ASCII — um teste de rótulo em NFC
quebrava só por isso, mascarado como 503 genérico; refazer o cluster com UTF8 resolveu sem tocar código nenhum.

Ver [[vuumbora-nucleo-corrida]] (0027, a FK em questão) e [[vuumbora-geografia-e-preco]] (0026, as duas funções).

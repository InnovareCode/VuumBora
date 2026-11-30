---
name: vuumbora-geografia-e-preco
description: Migracao 0026 (fatia G1 do plano M3/M4) — categorias, area de servico sem PostGIS, pontos proprios, tarifa versionada (rascunho->publicada->imutavel, valid_to derivado), cotacao assinada e imutavel com purga de 30 dias; armadilhas de CHECK em ordem alfabetica, coluna gerada, FK atras de gatilho e suite com WIP de outro agente
metadata:
  type: project
---

0026_create_geography_and_fares.sql (27/11/2026). Rollback em docs/sql/rollback/0026_down.sql. Proximo numero: 0027.

**Decisoes de modelagem (reusar, nao re-derivar; o cabecalho da migracao e a fonte):**
- Tarifa = mesmo padrao da lista de documentos (0024): versao nasce rascunho (valid_from NULL), valores (fare_rule_rates) so mudam no rascunho (FOR SHARE na versao), publicar = `UPDATE ... SET valid_from = now()` (gatilho poe clock_timestamp sob advisory lock global 'fare_rule_versions'). Publicada (vigente OU fechada) e imutavel ate para o dono. **valid_to e DERIVADO** (view fare_rule_version_periods, lead()) — "fechar a anterior" nunca e UPDATE. Vigente = `current_fare_rule_version(city)` / view current_fare_rules.
- Regras de publicacao (23514): has_rates, covers_enabled_categories, no_test_after_real, valid_from_monotonic. Autor so `dono` ativo (42501 author_role); tarifa real exige autor (CHECK). idempotency_key por (created_by, key), gravada no INSERT.
- Ligar categoria exige valor na versao vigente (23514 ride_categories_enabled_has_fare): ordem e publicar versao com o valor, depois ligar. Mesma trava da publicacao.
- Area: polygon jsonb validado por CHECK (espelha assertValidPolygon do dominio), bbox_* GERADAS do contorno. Banco confere so a CAIXA (pega lat/lng trocadas); poligono fino e da API (N7). Uma ativa por cidade (indice unico parcial).
- Cotacao: imutavel (42501 em UPDATE ate para o dono), created_at = clock_timestamp do banco, expires_at vem da API (assina com ele), CHECK ttl <= 305 s. Gatilho: passageiro ativo, versao VIGENTE (publicar no meio = recalcular), categoria ligada, preco >= minimo, origem/destino na caixa. FK composta (fare_version_id, category_slug) -> fare_rule_rates.
- LGPD: cotacao sai em 30 dias (purge_fare_quotes SECURITY DEFINER, lotes) e NA HORA na exclusao da conta (gatilho AFTER UPDATE OF status em accounts, SECURITY DEFINER) — evitou reescrever delete_account (e o rollback com corpo identico).
- Sementes PROVISORIAS: poligono da Grande Natal (desenho da equipe), 21 pontos com coordenadas ESTIMADAS (provisional=true), tarifa de TESTE com os numeros do mock K0.

**Armadilhas medidas:**
- CHECKs sao avaliados em ordem ALFABETICA de nome: o CHECK da caixa (bbox_...) disparava antes do de validade (polygon_valid) e o erro saia com o nome errado. CHECK que depende de outro: condicionar (`NOT valido OR ...`).
- Funcao em coluna GERADA/CHECK: so funcoes do sistema no corpo (restauracao roda com search_path vazio) e devolver NULL em entrada invalida, nunca lancar (senao o erro e de cast, nao 23514 com o nome da regra).
- Gatilho BEFORE roda antes da FK: para provar a FK, `ALTER TABLE ... DISABLE TRIGGER` dentro de transacao desfeita. session_replication_role=replica NAO serve: desliga as FKs tambem (RI sao gatilhos).
- Violacao de indice unico: err.constraint = nome do INDICE.
- Suite com WIP de outro agente (Vega em apps/api/src) quebrou 2 testes que nao eram meus (provado: falham igual sem a 0026). Prova limpa: `git archive HEAD apps/api docs/sql tsconfig.base.json package.json | tar -x -C node_modules/.cache/<dir>` + copiar so os meus arquivos; node acha o node_modules da raiz e o diretorio e ignorado pelo git.
- A suite deixa vuumbora_api NOLOGIN (teste de ativacao do papel): `ALTER ROLE vuumbora_api LOGIN` antes do conferir-papel-api.mjs (28000 = papel sem login).
- typecheck:test tem 2 erros PRE-EXISTENTES no HEAD (src/lib/bcrypt-pool.ts:326 e migration-runner.test.ts assert.ok com report.error).

Ver [[vuumbora-documentos-motorista]] e [[vuumbora-modelo-de-dados]].

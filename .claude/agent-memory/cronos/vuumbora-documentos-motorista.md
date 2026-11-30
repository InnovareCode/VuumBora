---
name: vuumbora-documentos-motorista
description: Migracoes 0024 e 0025 (fatia D1 do plano M3/M4 e o endurecimento pos-Orion) — cities, lista de documentos versionada por cidade, drivers/vehicles/driver_documents, vinculo N3, aprovacao N4, suspensao com autor, disponibilidade separada, armadilha do regex {m,n}>255, rollback generico do runner e mutacao por rollback
metadata:
  type: project
---

0024_create_driver_documents.sql (27/11/2026). Rollback em docs/sql/rollback/0024_down.sql.
0025_harden_driver_documents.sql (27/11/2026, achados do Orion na D1). G1 virou a 0026 (ver vuumbora-geografia-e-preco).

**0025 (o que mudou na regra; o cabecalho da migracao e a fonte):**
- Aprovar doc: tipo na lista vigente (senao 23514 type_in_current_list), has_expiry exige expires_on, teto = city_today + document_types.max_validity_days (cnh 3653, crlv 731, criminal_record 365 — PROVISORIOS). driver_approval_blockers: aprovado sem data de tipo com validade = document_missing.
- drivers: sair de suspended exige reinstated_by (revisor/dono ativo); suspensao FICA na linha; nova suspensao limpa reinstated_*; approved_at = primeira aprovacao; campos de decisao travados fora da transicao (42501, ate o dono); 'deleted' so com accounts.status='deleted'.
- Ficar online = `driver_availability_blockers(id)` (status primeiro + approval blockers via WITH ORDINALITY). driver_approval_blockers NAO olha status.
- Ninguem decide o proprio cadastro: e-mail do admin (lower/btrim) = accounts.email -> 42501 (*_not_self / drivers_actor_not_self).
- storage_key LIKE 'driver-docs/<driver_id>/%'; review_note apagavel na retirada e em doc withdrawn (so para NULL); delete_account apaga a nota.
- Correcao do comentario do drivers_cpf_key (0024 l.453): CPF so e unico entre motoristas VIVOS; lista de impedidos pos-exclusao e decisao do dono/advogado (I-3), nao implementada.

**Decisoes de modelagem (reusar no G1, nao re-derivar):**
- `cities(code PK 'natal', ibge_code, timezone)` e o dono de "por cidade": G1 (service_areas, fare_rule_versions) deve fazer FK para `cities(code)`, nao texto solto. "Hoje" de validade = `city_today(code)` (fuso da cidade).
- Lista de documentos versionada: `document_requirement_versions` nasce RASCUNHO (gatilho zera published_at), itens so mudam com versao rascunho (FOR SHARE na versao), publicar = `UPDATE ... SET published_at = now()` (gatilho poe clock_timestamp sob advisory lock, exige >=1 item obrigatorio e ordem crescente). Publicada = imutavel ate para o dono. Vigente derivada pela view `current_document_requirements` (mesmo padrao da 0021). Diferente da 0021 porque aqui a versao tem N itens: por isso rascunho->publica.
- `document_types.scope` 'vehicle' (CRLV) exige `vehicle_id`; FK composta (vehicle_id, driver_id) -> vehicles(id, driver_id). Placa/marca/modelo/ano imutaveis na linha (trocar de carro = linha nova, CRLV volta a bloquear).
- driver_documents: cada linha e UM envio; maquina de estados no gatilho (awaiting_upload -> submitted -> approved/rejected; approved -> expired; vivos -> superseded; qualquer -> withdrawn). Decisao gravada uma vez (linha esperada = OLD + campos da transicao; NEW IS DISTINCT FROM esperado -> 42501). Revisor so `revisor_documentos`/`dono` ativos (decisao 9 no banco). Superseder o antigo ANTES de aprovar o novo (indices unicos parciais).
- `driver_approval_blockers(id)` e a unica definicao de "pode ser aprovado / ficar online"; gatilho de drivers recusa status 'approved' com bloqueio (23514 drivers_approval_blocked). Status nao rebaixa com lista nova: disponibilidade consulta a funcao.
- Vinculo N3 por gatilho no INSERT de drivers (conta driver ativa e verificada + candidatura approved de mesmo e-mail) + funcao `link_driver_application`. Escolhi gatilho em vez de FK composta (accounts.id, account_type) para nao criar indice unico novo em accounts.
- delete_account (0022) estendida: drivers -> 'deleted' com CPF/CNH/endereco NULL (CHECK drivers_deleted_scrubbed), veiculo inativo, documentos 'withdrawn' (marca para o descarte do objeto, que e do operador).

**Armadilhas medidas:**
- Regex do Postgres recusa contagem de repeticao > 255 (`{0,400}` -> 2201B invalid repetition count). E o CHECK com esse regex PASSA no CREATE TABLE: so quebra ao avaliar a primeira linha. Limite de tamanho vai em `length()`. Licao: CHECK com regex so esta provado depois de um INSERT real.
- `migration-runner.test.ts` cenario 4 e generico: sobe tudo depois da 0023 sobre dados do S1, desce pelos rollbacks em ordem inversa e compara snapshot do catalogo (rel/col/con/fn/tg/idx + ACL) com o da 0023. Toda migracao nova PRECISA de `docs/sql/rollback/NNNN_down.sql` ou esse teste falha. A 0023 (Vega) nao tem rollback.
- pg_dump no Windows: psql/pg_dump precisam de `PGCLIENTENCODING=UTF8`, senao aplicar .sql com acento falha em varias migracoes.
- Rodar a suite em PG proprio: `.env.example` sem as linhas de DATABASE_URL vira o arquivo de DOTENV_CONFIG_PATH (a suite exige ALLOWED_ORIGINS/ADMIN_ALLOWED_ORIGINS; arquivo inexistente nao basta mais).

- Rollback que restaura funcao: gerar o corpo com `sed -n 'a,bp'` da migracao anterior (md5(prosrc) do snapshot exige texto identico); conferir com diff do snapshot (o do migration-runner agora inclui comentarios de relacao e funcao).
- Mutacao "migracao removida" sem mexer no repo: aplicar NNNN_down.sql no banco da suite + `INSERT INTO schema_migrations` falso da NNNN (o runner so olha o id) -> rodar os testes -> DROP DATABASE do banco da suite (nao basta apagar a linha falsa: os testes rodados sem a regra gravam dado que a regra nova recusa, o ADD CONSTRAINT da migracao falha e a suite INTEIRA cai no before() — custou uma rodada completa na 0025). Teste negativo deve COMECAR pela recusa nova, senao falha por coluna ausente (42703) e nao prova a regra.
- Sonda de privilegio sem efeito: `DELETE ... WHERE false` / `INSERT ... SELECT ... WHERE false` ainda dao 42501 (privilegio conferido no inicio da execucao). Usado no conferir-papel-api.mjs.
- Bash tool: heredoc grande com crases/aspas (codigo TS) falhou com "unexpected EOF"; para anexar bloco grande em .ts use Edit.

Ver [[vuumbora-identidade-e-auditoria]] (papel restrito, matriz WRITES) e [[vuumbora-modelo-de-dados]].

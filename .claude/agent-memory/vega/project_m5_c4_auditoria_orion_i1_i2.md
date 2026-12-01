---
name: project-m5-c4-auditoria-orion-i1-i2
description: M5-C4, rodada de correção pós-auditoria do Órion (01/12/2026) — I-1 (quote.isTest nunca checado) e I-2 (replay de idempotência admin não compara o motivo); como fabricar uma cotação REAL em teste sem quebrar o resto da suíte
metadata:
  type: project
---

Correção de 2 achados IMPORTANTES do Órion na auditoria da [[project-m5-c4-nucleo-corrida-servidor]] (0
crítico, liberado para deploy com os dois pendentes). Zona: `apps/api/src/trips/passenger-service.ts`,
`admin-service.ts`, teste em `apps/api/test/trip-lifecycle-routes.test.ts`.

**I-1 — flags de homologação são independentes.** `allowUnbilledTrips` (N17, env `ALLOW_UNBILLED_TRIPS`) e
`ALLOW_TEST_FARES` (N8, decide se existe `fare_rule_versions.is_test=true` vigente) podem ficar dessincronizadas
por erro humano de configuração. `requestTrip` já buscava `quote.isTest` e nunca checava — corrigido com
`if (!quote.isTest) return { status: 503, body: { kind: 'trips_not_available' } }` logo depois do check de
categoria, reusando o `kind` que já existe para "corridas sem cobrança desligadas" (mesmo significado prático
para o cliente).

**I-2 — idempotência própria sem comparar o conteúdo.** `adminCancelTrip` não usa `idempotency.ts#withIdempotency`
(FK de `idempotency_keys.account_id` não aceita `admin_users.id`, ver [[project-m5-c4-nucleo-corrida-servidor]]);
o replay por `SELECT ... FROM trip_events` devolvia o resultado antigo mesmo com um `reason` novo DIFERENTE, e o
motivo novo nunca era gravado — numa rota cujo propósito é auditoria, isso é perda silenciosa de rastro.
Corrigido: o `SELECT` do replay agora traz `reason` também, e `replay.rows[0].reason !== reason` devolve
`{ kind: 'idempotency_key_reused' }` — o 409 que `withIdempotency` genérico já usa para corpo divergente na
mesma chave. Precisou acrescentar esse `kind` em `AdminCancelOutcome`; `admin-route.ts` já tinha o mapeamento
para 409 pronto (sobrava do contrato genérico), não precisou tocar na rota.

**Como fabricar uma cotação REAL (`is_test=false`) em teste sem quebrar a suíte:** `fare_quotes_version_current`
(gatilho da 0026) exige que `fare_version_id` seja a vigente DA CIDADE da versão — publicar uma versão real em
`'natal'` é IRREVERSÍVEL (versão publicada é imutável) e mudaria `current_fare_rule_version('natal')` para TODO
teste seguinte no mesmo banco (que persiste entre execuções, ver [[project-m5-c4-nucleo-corrida-servidor]]),
quebrando dezenas de outros testes que esperam a tarifa de teste semeada. Solução: criar uma CIDADE PRÓPRIA só
para o teste (`cities` + `service_areas` ativa cobrindo as coordenadas de origem/destino do arquivo + versão
`is_test=false` publicada com `created_by` de admin `'dono'` ativo, ver `fare_rule_versions_author_role`) —
isola o cenário sem tocar a tarifa vigente que o resto da suíte usa. Padrão de fixture (`draftVersion`/`publish`)
já existia em `geo-fare-db.test.ts`; adaptei para cidade isolada em vez de reusar `'natal'`.

**Achado colateral (não é bug do app): a receita de bootstrap do papel estava errada.** `GRANT ALL ON SCHEMA
public TO vuumbora_api` (receita antiga, já corrigida em [[project-m5-c4-nucleo-corrida-servidor]]) inclui
`CREATE`, que nenhuma migração depois revoga (0012 só concede `USAGE` quando CRIA o papel do zero) — fica
vazado pra sempre nesse banco de teste. `apps/api/test/activate-api-role.test.ts` prova isso sozinho (reprova
com `[FALHA] DDL (CREATE TABLE) é recusado`); `REVOKE CREATE ON SCHEMA public FROM vuumbora_api;` resolve sem
precisar remigrar. 1ª rodada completa (811 testes) deu 810/1 (só essa falha de ambiente); corrigido o grant,
uma 3ª rodada completa do zero (banco remigrado) deu **811/811, 0 falha** — essa é a prova final.

**Prova por mutação (exigida pelo Atlas):** `git stash` só dos dois arquivos de `src/trips/` (não do teste),
rodei a suíte — os dois testes novos falharam exatamente como esperado (200 em vez de 503/409) — depois
`git stash pop` para reaplicar a correção. Suíte inteira (62 arquivos, `node --import tsx --test
--test-concurrency=1 test/*.test.ts`) rodada contra Postgres 18 dedicado (porta 5495, fora da faixa usada por
outra sessão) com a receita de [[project-m5-c4-nucleo-corrida-servidor]].

---
name: project_pg03_cd02_d15_categoria_sos_email
description: PG-03/CD-02 (conceder categoria a motorista) e D-15 (e-mail do SOS) fechadas em 03/12/2026 — migração 0047, decisões de produto declaradas, bug do guard corrigido no caminho
metadata:
  type: project
---

Duas dívidas do `docs/itens-abertos.md` bloco 3, fechadas na mesma tarefa.

## PG-03/CD-02 — conceder/revogar categoria MODIFIER a um motorista

A tabela e o gatilho já existiam inteiros desde a 0028 (`driver_category_eligibility`) — só faltava a
rota, mesmo padrão "tabela+domínio+contrato sem rota" que já apareceu 5x no projeto (ver
[[project_m5_c11_c12_avaliacao_favorito_sos_compartilhar]]).

**Decisões de produto declaradas** (documentadas no cabeçalho da migração 0047 e de
`admin-driver-category-service.ts`, não só na minha cabeça):
- Quem concede/revoga: papel `dono`/`operacao`. SEM step-up — é decisão de CASO (motorista específico),
  não mutação de CONFIGURAÇÃO (o único gênero que exige reautenticação neste projeto: SMTP, despacho,
  categorias GLOBAIS, geografia, armazenamento).
- Revogável: sempre.
- Corrida em andamento: a revogação NUNCA afeta — só filtra a PRÓXIMA busca de candidatos do despacho
  (`dispatch/repository.ts` lê `status='active'` no instante da busca). Mesmo princípio que
  `drivers_offline_on_exit` (0028) já aplica à suspensão.
- Idempotência por RESULTADO, não só por chave: conceder o que já está `active` é 200 de novo sem
  auditoria nova; revogar o que já não está `active` (inclusive nunca candidatado) também é 200 — mesmo
  espírito de `clearFavoriteDriver` ("já sem favorito também é sucesso"). Isto é DIFERENTE do padrão de
  `driver_applications` (approve/reject são mutuamente exclusivos, repetir com estado já decidido e chave
  diferente é 409) — aqui grant/revoke são AÇÕES MONOTÔNICAS sobre o mesmo recurso, não decisões opostas.

**Bug achado e corrigido no caminho (migração 0047):** o gatilho original (0028) só checava "motorista
approved" no `INSERT`. Minha primeira versão do gatilho estreitou a checagem para "só quando
`NEW.status = 'active'`" e isso quebrou o teste já existente "motorista não approved é recusado" — porque
o INSERT de uma candidatura `pending` (sem especificar status) também precisa dessa checagem (regra
original da 0028: qualquer candidatura nova exige motorista approved, não só a que já nasce active).
Correção: `(TG_OP = 'INSERT' OR NEW.status = 'active') AND NOT EXISTS (...)`. Lição: ao estender um
gatilho existente, correr a suíte ANTES de generalizar — a condição "só p/ ativo" parecia certa e só
quebrou rodando `driver-presence-db.test.ts`.

**Arquivos:**
- `apps/api/migrations/0047_driver_category_eligibility_admin_grant.sql` (+ `docs/sql/rollback/0047_down.sql`)
  — `status` ganha `'revoked'`, coluna `decision_idempotency_key`, gatilho estendido.
- `apps/api/src/repositories/driver-category-repository.ts` — `listDriverCategoryEligibility` (LEFT JOIN
  com `ride_categories kind='modifier'`, status `null` quando nunca candidatado), `grantDriverCategory`/
  `revokeDriverCategory` (UPSERT/UPDATE com `WHERE status <> 'active'` / `= 'active'`, mesma técnica de
  `updateDriverApplicationStatus`), `findDriverCategoryDecisionState`.
- `apps/api/src/services/admin-driver-category-service.ts`, `apps/api/src/routes/admin-driver-category-route.ts`.
- Testes: `apps/api/test/admin-driver-category-routes.test.ts` (13 casos, HTTP real) +
  2 casos novos em `driver-presence-db.test.ts` (prova do gatilho direto no banco).

**Contrato HTTP** (prefixo `/v1/admin`, igual a `driver-applications`):
- `GET /drivers/:driverId/categories` → `{ok:true, data:{items:[{categorySlug,categoryName,status,requestedAt,reviewedBy,reviewedAt}]}}`.
  `status` é `null`/`'pending'`/`'rejected'`/`'active'`/`'revoked'` (nunca `'approved'` na prática — não
  usado por nenhum caminho de código hoje, só existe no CHECK por herança da 0028).
- `POST /drivers/:driverId/categories/:categorySlug/grant` e `.../revoke` — exigem `Idempotency-Key`,
  CSRF, papel `dono`/`operacao`. 200 `{ok:true, data:{categorySlug,status,decidedAt}}`; 404 driver;
  400 `invalid_category` (categoria não é `modifier`); 409 `driver_not_approved` (só no grant).

## D-15 — e-mail de aviso do SOS

`raiseSafetyAlert` (`relation-service.ts`) já gravava o alerta desde C11+C12; faltava avisar alguém.
Reaproveitei a infraestrutura de e-mail existente (`mailer.ts`/SMTP cifrado no banco) via
`runInBackground` (mesmo padrão de `account-recovery-service.ts`, "Aviso ao titular (I-7)").

**Decisão inegociável, testada explicitamente:** falha de SMTP (ausente ou fora do ar) NUNCA desfaz o
alerta já gravado em `trip_safety_alerts` — o e-mail é best-effort, depois do `COMMIT`, cada destinatário
tentado independentemente (`for` com `try/catch` por endereço, não `Promise.all`). Teste
`entrega de e-mail falhando...` em `trip-relation-routes.test.ts` usa `FakeMailbox.failing=true` e prova
o 200 + a linha no banco mesmo assim.

**Quem recebe:** `admin_users` com papel `dono`/`operacao`, ativos (`listActiveAdminEmailsByRole`, nova
função em `admin-user-repository.ts`) — o mesmo papel que já lê `GET /v1/admin/safety-alerts`.

**Replay não duplica e-mail:** `withIdempotency` cacheia a resposta sem rodar `run()` de novo — o envio só
dispara quando `run()` EXECUTA de fato. Marquei isso com uma variável de closure (`freshAlertId`), setada
SÓ dentro do `run()`, e só disparo o e-mail se `freshAlertId === outcome.body.alertId` depois do `COMMIT`.
Sem essa distinção, repetir a chamada (retry de rede) reenviaria o aviso a cada tentativa.

**Fiação:** `app.ts` agora cria UMA instância de `MailPort` (`createSmtpMailer` ou `options.mail` de
teste) e passa para `registerAuthRoutes` E `registerTripRelationRoutes` — antes só a primeira a usava.
`RelationServiceDeps`/`RelationRouteSetup` ganharam o campo `mail`.

**Teste reaproveitado, não arquivo novo:** `test/trip-relation-routes.test.ts` já construía o app com
`FakeMailbox` injetado (para os e-mails de verificação do `registerAndLogin`) — só acrescentei um
`describe` novo ali, sem duplicar o setup de passageiro/motorista/corrida. `FakeMailbox.failing` (de
`test/helpers/identity-kit.ts`) é o que permite simular SMTP fora do ar sem mexer em variável de ambiente.

## Armadilha geral confirmada de novo

Toda vez que uma tabela nasce numa migração e só os TESTES inserem linha direto por SQL (nunca uma
rota/serviço), é sinal de dívida — ver `MODIFIER_CATEGORIES`/comentário em `dispatch/repository.ts` e o
padrão repetido em [[project_m5_c11_c12_avaliacao_favorito_sos_compartilhar]]. Grep rápido:
`grep -rln "NOME_DA_TABELA" src` vazio ou só em `migrate.ts`/repository de LEITURA é a bandeira.

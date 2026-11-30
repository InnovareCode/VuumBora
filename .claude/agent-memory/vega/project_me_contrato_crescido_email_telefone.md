---
name: project-me-contrato-crescido-email-telefone
description: GET /v1/auth/me ganhou email/emailVerified/phone (30/11/2026) — onde o tipo novo mora, por que AccountSummary não cresceu, e a armadilha do fake-server/mock que quebra ao mudar esse contrato
metadata:
  type: project
---

Pedido do Atlas: Perfil do passageiro precisava de e-mail/telefone, que `me()` não devolvia. Cresci SÓ `GET /v1/auth/me`,
não `AccountSummary` (login/register/logout-all continuam sem email/phone — dado pessoal, só o dono vendo a si mesmo).

**Onde mora:**
- `apps/api/src/domain/auth.ts`: `AccountProfile extends AccountSummary` (`email`, `emailVerified`, `phone: string | null`).
- `apps/api/src/repositories/identity-repository.ts`: troquei `findAccountById` (só usada pelo `/me`) por
  `findAccountProfileById`, que já seleciona `email, email_verified_at, phone`. Não existe outro call site: segura mudar
  a query sem medo de vazar os campos novos para outra rota.
- `apps/api/src/services/identity-service.ts::getAccount` devolve `AccountProfile | null` agora.
- `packages/api-client/src/identity/types.ts::AccountWithConsent` (não `AccountSummary`) ganhou os 3 campos.
  **O tipo do contrato de identidade mora em `packages/api-client`, não em `packages/domain`** — esse pacote é só
  regra pura (fare, geo, quote, trip-lifecycle), sem nada de identidade. Pedido que disser "o tipo em packages/domain"
  para isto está mirando o pacote errado; confirmei com `grep -rln AccountSummary packages/domain` vazio.
- `http-adapter.ts::parseAccountWithConsent` exige `email` (string não vazia), `emailVerified` (boolean) e `phone`
  (`null` OU string não vazia — ausente é `unknown`, igual à regra do `consent`).
- `mock-adapter.ts`: `MockAccount` ganhou `phone: string | null`; adicionei `normalizeBrazilianPhoneForMock` (cópia
  pequena e proposital do `normalizeBrazilianPhone` real) porque o mock antes só validava 10-13 dígitos e NUNCA
  guardava o telefone — paridade com a API real (mesmo princípio de [[project_g2_g4_geo_cotacao]]).

**Armadilha que custou 2 rodadas de teste:** mudar o que `/me` devolve quebra qualquer fixture de teste que monte o
corpo de `/me` à mão. `packages/api-client/test/helpers/fake-identity-server.ts` tinha `{ ...ACCOUNT, consent }` sem os
3 campos novos — todo teste do http-adapter que chama `.me()` (uns 10, incluindo testes de SessionManager que nem são
sobre `/me`) passou a receber `unknown` e falhar. Resolvido com uma constante `ME_CONTACT` exportada do fake-server e
espalhada (`...ACCOUNT, ...ME_CONTACT`) nos scripts manuais que não usam o handler padrão. Regra para a próxima vez
que o contrato de `/me` crescer: `grep -rn "GET /v1/auth/me'" packages/api-client/test` ANTES de mudar o parser, porque
qualquer `server.script(...)` manual precisa do campo novo também — o handler padrão do fake-server é só 1 dos ~12
lugares que montam esse corpo.

**Teste de regressão real (não só unitário):** rodei a suite inteira do `apps/api` contra Postgres 18 descartável
(porta 5490, `initdb -A trust -U postgres -E UTF8 --locale=C`, `createdb vuumbora_api_test` — bate com o `.env` já
gitignorado do repo). 713 testes, só 1 quebrou de verdade: `legal-consent-api.test.ts` tinha
`assert.deepEqual(Object.keys(first.body.data).sort(), [...])` com a lista EXATA de campos do `/me` — contrato
antigo codificado no teste, correto atualizar (não bypassar). Prova por mutação: comentei o spread de `email`/`phone`
na rota, os 2 testes novos (`apps/api/test/identity.test.ts`) quebraram como esperado, restaurei e ficou verde de novo.

**Decisão de modelagem:** `phone` é `string | null` em TODA camada (banco → `AccountProfile` → `AccountWithConsent` →
JSON) — nunca `''`. O parser do http-adapter recusa string vazia (vira `unknown`), igual trataria qualquer outro campo
fora do contrato.

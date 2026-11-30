---
name: project-exclusao-conta-e-retencao-f11-f03
description: Exclusão de conta (delete_account, migração 0022), retenção estendida (access_log 180 dias, candidatura/lista de espera), hash de IP no log fora de /v1/auth, e a rede de teste Q1/Q2/Q3 da Íris (bcrypt estático, orçamento por razão, sondagem com corpo válido) — F11/F03 do plano mestre
metadata:
  type: project
---

Fonte: `docs/juridico/pendencias-para-o-advogado.md` (itens 3, 12, 14, 16, 19) e `docs/veredito-iris-s1-passada-5.md`
(Q1 a Q3). Contrato real em `docs/contrato-identidade-apps.md`.

**Exclusão de conta (item 3) — `POST /v1/auth/delete-account`:**
- Reautentica por senha (Bearer + `{password}`), classe `credentials()` (gasta bcrypt), progressiva por par PRÓPRIO
  (`delete_account:<accountId>|ip:...`, escopo `login` reaproveitado — não precisa de migração nova para o escopo).
- `delete_account(p_account_id, p_scrub_password_hash)` (migração `0022_account_deletion.sql`) faz tudo numa
  transação: `accounts` (e-mail/nome/telefone → genérico, `birth_date` → NULL, `status='deleted'`, `deleted_at`),
  `account_credentials` (hash SOBRESCRITO pelo descartável — a API não tem DELETE nessas tabelas, 0017; é UPDATE, não
  apagar linha), `devices` (rótulo NULL + revogado), `refresh_token_families` (revogadas, `revoke_reason =
  'account_deleted'`, novo valor na lista fechada), `account_email_codes` (fechados). `account_consents` e
  `access_log` NUNCA tocados (é o que a lei obriga manter). SECURITY INVOKER (não DEFINER: a API já tem UPDATE em
  tudo que a função toca, 0017 — diferente de `reclaim_unverified_account`, 0020, que PRECISA de DEFINER porque faz
  DELETE).
- Idempotente por `FOR UPDATE` na linha da conta: 2ª chamada (ou concorrente) devolve `already_deleted`. Pela HTTP
  isso quase não se manifesta: a 1ª chamada já revoga a sessão usada, então uma 2ª com o MESMO token cai em `401` no
  `requireAccount` antes de chegar à função.
- `getDummyHash(config.bcryptCost)` (já existia para disfarçar e-mail inexistente no login) é reaproveitado como
  valor de SCRUB do `password_hash` — evita gerar outro hash só para isso; é seguro porque `status='deleted'` já
  bloqueia login independente da credencial.
- Teste: `test/identity-account-delete.test.ts` (HTTP de ponta a ponta) + `test/runtime-role.test.ts` (prova que
  `delete_account()` funciona com o papel `vuumbora_api`, SECURITY INVOKER). Mutado em cópia (não no banco
  compartilhado — ver `[[feedback_teste_mutacao_e_banco_compartilhado]]`): SQL (sem revogar sessão, sem anonimizar,
  sem checar já-excluída) e TS (ignorar resultado do `bcrypt.compare`, desligar o gate da espera progressiva) — todos
  pegos; nenhum mutante sobrevivente.

**Retenção estendida (itens 12 e 14), `lib/identity-retention.ts`:**
- `accessLogDays`: 90 → **180** (6 meses, Marco Civil art. 15, por analogia — advogado não confirmou ainda).
- Novos campos `driverApplicationsDays` e `waitlistSignupsDays` (padrão 180, igual ao access_log — prazo
  PROVISÓRIO: a pergunta ao advogado sobre o prazo certo não tem resposta, só não deixar "pra sempre" enquanto isso).
  Ambas tabelas só têm `created_at` (sem `updated_at`), então o prazo conta da criação.
  Script `scripts/retention-identity.mjs` ganhou `--driver-applications-days`/`--waitlist-signups-days`. NENHUM grant
  novo: a retenção já roda com a credencial DONA (owner), que sempre teve DELETE nessas tabelas.

**IP no log fora de `/v1/auth` (item 16):** `app.ts`'s serializer `req` logava `request.ip` em claro para
candidatura/lista de espera/painel/saúde. Agora vai `hashIpForLog(ip)` (`lib/ip-bucket.ts`): HMAC-SHA256 truncado a
16 hex com chave ALEATÓRIA DO PROCESSO (não o `AUTH_PEPPER` — que é estável entre requisições de propósito para
rate-limit/trilha, e só existe quando a identidade está configurada; o log precisa valer SEMPRE, mesmo sem
`AUTH_PEPPER`). Não é para limite nem para busca, só para um humano reconhecer "é o mesmo IP" numa investigação —
não precisa ser estável entre reinícios. Dentro de `/v1/auth` continua sem logar IP nenhum (nem em claro, nem hash).
**Armadilha de teste:** `t.logs()` ACUMULA desde o `before()` do arquivo — um teste que roda DEPOIS de outro que já
logou "remoteAddress" vê isso na string inteira; comparar só a FATIA nova (`logs().slice(before)`), não o buffer
cheio, senão o teste passa por acidente OU falha por lixo de teste anterior, não pelo que ele diz testar. A
configuração do nginx/Easypanel do site é frente do Vulcano, fora deste escopo.

**Item 19 (aceite pendente não bloqueia nada ainda):** não dá pra "ligar o preHandler nas rotas de compromisso novo"
porque **não existe nenhuma rota de compromisso ainda** (sem corrida, sem "ficar online" — confirmado por grep em
`src/routes`). `requireCurrentConsent` já existe e está pronto (`src/hooks/require-current-consent.ts`); a pendência
fica registrada para quando a primeira rota desse tipo nascer (o teste `consent-gate-coverage.test.ts` já reprova se
alguém esquecer).

**Rede de teste Q1-Q3 (veredito da Íris, passada 5):**
- **Q1** (`test/bcrypt-static-scope.test.ts`): teste ESTÁTICO (varre `src/**/*.ts`, sem subir app) que exige que só
  `lib/bcrypt-worker.ts` e `services/admin-auth-service.ts` importem `bcryptjs`. É a rede que faltava: tirar o bcrypt
  do pool em login/cadastro/login do admin passava a suíte INTEIRA (custo 4 nos testes, ~1 ms na principal — ninguém
  vê), e só uma rajada de custo real pegaria, nem sempre.
- **Q2** (`test/bcrypt-ceiling.test.ts`): o orçamento da parada total do laço (antes, 1000 ms fixos) virou RAZÃO —
  `Math.max(300, 2 * single)`, onde `single` é UMA comparação de custo 12 medida AGORA, numa `BcryptPool` própria
  (não a `appBcrypt()` que o teste satura), com a máquina ociosa (padrão já usado em `bcrypt-pool.test.ts`). Por quê:
  1000 ms fixos eram ~2 comparações NESTA máquina; num runner mais rápido o MESMO defeito soma menos que 1000 ms e o
  limite fixo deixava passar (calculado: a 4x a velocidade, M1b somaria 651 ms, abaixo de 1000). A razão acompanha a
  máquina — a margem sobre o DEFEITO original (não sobre o ruído) se mantém.
- **Q3** (`test/consent-gate-coverage.test.ts`): a sondagem sem sessão agora chama cada rota DUAS vezes — sem corpo
  (pega autenticação escondida por nome/hook) E com corpo/consulta/parâmetro GENÉRICOS válidos (JSON `{}`, `?probe=1`,
  `:param` em formato UUID) — pega rota que usasse `schema.body`/`schema.querystring`/`schema.params` do Fastify,
  cujo 400 de validação (ANTES do `preHandler`) escondia a autenticação real atrás de um código que não é `401
  unauthorized`. Hoje nenhuma rota real usa `schema` do Fastify (zod dentro do handler) — é rede para o futuro.
  Limitações que CONTINUAM (documentadas no próprio teste, não corrigidas): autenticação própria com outro código
  401/403, portão de mentira, portão escondido em rota `exempt`.

Todos os três (Q1/Q2/Q3) com canário: mutante aplicado e confirmado pego, revertido antes de seguir.

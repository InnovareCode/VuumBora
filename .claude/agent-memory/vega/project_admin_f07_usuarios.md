---
name: project-admin-f07-usuarios
description: Backend da gestão de usuários do painel (F07, apps/api) — listar/criar/desativar/reativar/trocar papel só pelo dono, ativação por token, a mudança de postura de segurança na migração 0023 (a API volta a escrever admin_users), e as correções da revisão S1 rodada 3g (timing de /auth/activate, revogar sessão na troca de papel, senha+TOTP em dono/financeiro, deadlock do último dono). Ler antes de tocar em admin-user-*, no contador de privilégios (runtime-role.test.ts) ou no inventário de rate limit.
metadata:
  type: project
---

Implementado em 22/11/2026 (`apps/api`), por cima da F11 (não tocada). Contrato:
`docs/contrato-admin-usuarios.md`. Migração **0023**.

## A decisão que mais importa aqui: reabrir INSERT/UPDATE em `admin_users`

A migração **0017** (revisão S1, achado I-3) tinha revogado TODO privilégio de
escrita da API (`vuumbora_api`) em `admin_users`/`admin_enrollment_tokens`,
com um teste dedicado (`test/runtime-role.test.ts`) provando que
`INSERT INTO admin_users ...` e `INSERT INTO admin_enrollment_tokens ...`
pela conexão da API davam `42501`. O motivo era real: SQL livre com essa
credencial forjava um `dono` com 2FA próprio.

O F07 pede exatamente o que a 0017 bloqueou: criar/desativar/reativar/trocar
papel PELA API. **Decidi reabrir, de forma estreita** (0023): INSERT+UPDATE
em `admin_users` (nunca DELETE — ninguém é apagado, só `deactivated_at`) e
INSERT+DELETE em `admin_enrollment_tokens` (emitir/invalidar token). A
compensação: a ÚNICA rota que grava ali é `/v1/admin/users/*`, atrás de
`requireAdminRole('dono')` + CSRF + **reautenticação por senha na própria
requisição** (mesmo padrão M-3 de `/2fa/disable`), nunca derruba o último
`dono` ativo, e toda escrita vai para `admin_audit_log`.

**Isto é uma mudança de postura de segurança, não só uma feature — registrei
isso no cabeçalho da própria migração 0023 e no fim de
`docs/contrato-admin-usuarios.md`, pedindo revisão do Órion antes do deploy.**
Se reaparecer uma tarefa parecida (reabrir um privilégio que uma migração
anterior fechou de propósito), o padrão é este: grant ESTREITO (só o que o
código novo de fato escreve), nunca DELETE num lugar que só devia desativar,
e dizer EM VOZ ALTA que é uma reversão parcial de controle, não escondê-la
num diff grande. `test/runtime-role.test.ts` tem a matriz e os `denied(...)`
atualizados — ao tocar privilégio de `vuumbora_api` de novo, sempre conferir
esse arquivo primeiro.

## Primeiro acesso: reaproveitei o token da 0016, para um propósito NOVO

`admin_enrollment_tokens` (migração 0016) só servia para o enrolamento
obrigatório do 2FA. Reaproveitei a MESMA tabela/mecanismo
(`issueEnrollmentToken`/`consumeEnrollmentToken`, sem alterar a assinatura)
para o **primeiro acesso**: quem é criado pelo painel nasce com um
`password_hash` de senha aleatória DESCARTADA na hora (nunca uma senha que
alguém escolheu por ele) e um token de ativação (TTL de 7 dias — mais longo
que o do 2FA, 48h, porque é entregue a alguém que ainda não tem NENHUM
acesso). `POST /auth/activate` (público, sem sessão) troca esse token pela
senha real.

**Decisão que economiza uma entrega extra**: se o papel exige 2FA
(`dono`/`financeiro`), a ativação JÁ devolve, na MESMA resposta, um
`enrollmentToken` NOVO para o 2FA — não preciso de um segundo convite fora de
banda do dono. A pessoa prova quem é com o token de ativação; o token de 2FA
sai de brinde.

**Limite conhecido, registrado no contrato**: não existe endpoint de
"reemitir ativação" se o token expirar/for perdido — só reativar/recriar.
Se incomodar no uso real, é um `issueEnrollmentToken` extra numa rota nova,
rápido de fazer.

## Último dono ativo: lock no CONJUNTO, não na linha

`countOtherActiveOwners` (repository) trava com `FOR UPDATE` TODAS as linhas
`role='dono' AND deactivated_at IS NULL` (não só a linha alvo) antes de
contar — é o que torna a trava segura contra duas desativações/trocas de
papel CONCORRENTES em donos DIFERENTES (a segunda espera a primeira comitar).
Guarda só dispara quando o ALVO em si está ativo (`target.deactivatedAt ===
null`) — rebaixar um dono JÁ desativado não é bloqueado, porque não tira
ninguém ativo de circulação.

**Como testar isso sem depender do histórico de outros arquivos de teste**:
o banco de teste é compartilhado e outros arquivos deixam dono(s) ativo(s)
para trás. Em vez de inventar isolamento complicado, o teste faz
`UPDATE admin_users SET deactivated_at = now() WHERE role='dono' AND
deactivated_at IS NULL AND id <> $alvo` para tornar o alvo DETERMINISTICAMENTE
o único ativo — seguro porque é um banco de teste descartável desta tarefa,
nunca produção nem um banco persistente entre sessões de outro agente.

## Inventário de rate limit (pedido do Atlas, revisão 3e do Órion)

Duas rotas do painel (`admin-email-settings-route.ts`,
`admin-driver-application-route.ts`) e três que eu mesmo quase deixei passar
(`admin-auth-route.ts::/auth/logout`/`/me`, `admin-two-factor-route.ts::/2fa/status`)
não declaravam `config.rateLimit` — caíam no limite GLOBAL por bloco /64,
compartilhado com QUALQUER outra rota sem cota (mesmo padrão do achado
F01-M1, já corrigido em `/v1/auth/me` e `/v1/legal/current`, mas não
propagado para essas rotas do painel). Criei `lib/admin-rate-limit.ts`
(`adminRouteRateLimit()`) para não repetir o objeto em cada rota, e
`test/rate-limit-coverage.test.ts` — enumera toda rota do app real
(`onRoute`) e reprova qualquer uma sem `config.rateLimit` explícito
(`rateLimit:false`, como `/healthz`, conta como explícito). Só quatro rotas
escapam, numa lista FECHADA e comentada no próprio teste: `/v1/auth/refresh`,
`/logout`, `/logout-all`, `/consents` (classe "sessão" de
`lib/ip-rate-limits.ts`, que usa o global de propósito). **Toda rota NOVA
sem cota própria falha este teste** — é o ponto dele.

## Armadilha de tipo (TS) encontrada

`registerAdminUserActivationRoute(app, rateLimit)` recebendo
`{ config: { rateLimit: unknown } }` não tipa contra o `RouteShorthandOptions`
do Fastify (`rateLimit` precisa ser `false | RateLimitOptions`, nunca
`unknown`). Corrigido tipando o parâmetro com a forma exata do objeto
(`{ max, timeWindow, keyGenerator }`), igual ao que `admin-rate-limit.ts` e
`lib/ip-rate-limits.ts` já declaram.

## Correções da revisão de segurança S1 rodada 3g (22/11/2026, por cima da fatia/f07 f3a208c)

O Órion achou 3 importantes + 1 sugestão (deadlock) na gestão de usuários; o Atlas decidiu corrigir os quatro
antes da main. Detalhe em `docs/privado/revisao-seguranca-s1-rodada3g.md` e no contrato atualizado
(`docs/contrato-admin-usuarios.md`). Os quatro, com a causa raiz:

1. **Oráculo de tempo em `/auth/activate`**: e-mail inexistente saía só com 1 SELECT; e-mail existente com token
   errado fazia SELECT + hash + UPDATE — a diferença de tempo revelava quais e-mails de admin existem. Corrigido
   fazendo SEMPRE o SELECT + hash + UPDATE, mesmo sem a conta: o `UPDATE` roda contra um id fixo que nunca existe
   (`DUMMY_ENROLLMENT_ADMIN_ID`, uuid nil) quando a conta não existe, batendo 0 linhas do MESMO jeito que um token
   errado de conta real bateria. Mesmo espírito do `getDummyHash` (`identity-service.ts`), adaptado para
   hash+UPDATE em vez de bcrypt (aqui o hash do token é rápido — sha256 — então o que precisava igualar era o
   trabalho do BANCO, não o da CPU).
2. **Troca de papel não revogava sessão do alvo**: só a desativação chamava `deleteAdminSessionsExcept`.
   Corrigido chamando em TODA troca de papel aplicada (`changed: true`), não só nas sensíveis — um admin já
   logado, promovido ou rebaixado, não continua com a sessão antiga.
3. **Senha + TOTP nas mutações que envolvem `dono`/`financeiro`** (a parte que a 0023 não conseguia fechar
   sozinha, porque é controle de APLICAÇÃO, não de banco): `gateForRole` (`admin-user-service.ts`) decide entre
   `gatePassword` (papel normal) e `verifyStepUp` (papel sensível, reuso do mesmo usado em `/settings/email`) só
   olhando o papel ENVOLVIDO — o NOVO ao criar/promover, o ATUAL ao reativar. Reativar exige o papel atual do
   alvo, só conhecido depois de ler o registro; por isso o gate ali roda numa leitura (`findAdminRecordById`,
   sem lock) ANTES da transação, e a transação confere de novo com a linha TRAVADA — se o papel mudou no
   intervalo de um jeito que pedia TOTP e só houve senha, devolve `retry` em vez de aplicar com prova fraca
   demais (TOCTOU defensivo, não pedido explicitamente pela revisão, mas barato de fazer já que o `retry` do
   ponto 4 existe).
4. **Deadlock (`40P01`) no "último dono"**: `countOtherActiveOwners` trava TODAS as linhas `dono` ativas; duas
   mutações concorrentes sobre dois donos DIFERENTES podem travar em ordem cruzada (A trava seu alvo, tenta travar
   o conjunto que inclui o alvo de B; B trava seu alvo, tenta travar o conjunto que inclui o alvo de A). Corrigido
   capturando `err.code === '40P01'` em `withLockedTarget` e devolvendo `{ kind: 'retry' }` → `409
   concurrent_update` (nunca 500). A regra em si nunca é violada; só quem perde a corrida precisa repetir.

**Como testar o ponto 4 sem flakiness**: NÃO tente provocar o deadlock real orquestrando duas transações HTTP
concorrentes (a ordem de lock cruzada depende de timing, não é garantida por `Promise.all`) e NUNCA monkeypatche
`pool.connect` (ver [[feedback-testes-e-edicao-armadilhas-s1]], o novo item sobre isto). Chame o SERVIÇO
(`deactivateAdminUser`) direto com um `pool` fake cujo `connect()` chama o `pool.connect()` DE VERDADE por dentro e
só embrulha o client devolvido (fault injection na N-ésima query DESSE client) — determinístico, sem tocar no
pool compartilhado.

## Ambiente de teste desta tarefa

Postgres descartável em `5490` (`C:/Program Files/PostgreSQL/18/bin`,
`initdb -A trust -U postgres`, `pg_ctl -o "-p 5490"` sem `-w`/em background,
`createdb vuumbora_api_test`). `.env` de `apps/api` reapontado de um banco
antigo (porta 5434, fora da faixa 5490-5499 que o Atlas reservou para mim) —
se achar esse arquivo apontando para outra porta numa sessão futura, é
resíduo de outra tarefa, não a configuração "oficial" do projeto.

---
name: project-scripts-papel-restrito-vuumbora-api
description: Os dois scripts de operador que ativam/conferem o papel restrito vuumbora_api em produção (apps/api/scripts/ativar-papel-api.mjs e conferir-papel-api.mjs) — por que a senha é base64url, como provar "permission denied" sem abortar a transação, e dois erros que já estavam na documentação (INSERT em admin_users "deveria falhar" e pepper "invalida senha"). Ler antes de tocar em qualquer script/doc sobre o papel vuumbora_api.
metadata:
  type: project
---

Implementado em 24/11/2026 (`apps/api`), em cima de [[project-admin-f07-usuarios]]. Dois scripts novos para o dono
rodar no Console do contêiner (pasta `/app`, Alpine, sem `psql`; `pg` já está em `/app/node_modules`):

- `scripts/ativar-papel-api.mjs` — com a credencial DONA (`MIGRATION_DATABASE_URL`, fallback `DATABASE_URL` com
  aviso, via `scripts/lib/owner-db-url.mjs`), gera senha `randomBytes(24).toString('base64url')` (só
  `A-Z a-z 0-9 - _`, nenhum caractere pede escape em URL), roda `ALTER ROLE vuumbora_api LOGIN PASSWORD ...`
  (escapado com `client.escapeIdentifier`/`client.escapeLiteral`, métodos de instância do `pg.Client` que não
  precisam de conexão — confirmado com `node -e "require('pg').Client.prototype..."`) e imprime a nova
  `DATABASE_URL` (mesmo host/porta/banco/parâmetros, só troca usuário+senha). Recusa ANTES de conectar se a URL
  resolvida já for `vuumbora_api` (sinal de que esqueceram `MIGRATION_DATABASE_URL`). Nunca loga `err.message`: a
  query de ALTER ROLE embute a senha nova via `escapeLiteral`, e um erro do driver pode ecoar trecho da query.
- `scripts/conferir-papel-api.mjs` — com `DATABASE_URL` (a da API), prova `current_user === 'vuumbora_api'`,
  `SELECT 1`, e que `DELETE FROM admin_users`, `UPDATE admin_audit_log` e qualquer DDL dão `42501`. Tudo numa
  transação com `ROLLBACK` final: **mesmo se uma checagem "passar" quando não devia** (ex.: rodado por engano com a
  credencial dona, que tem permissão de verdade), nada fica no banco.

## O padrão para testar várias recusas na MESMA transação: SAVEPOINT por probe

Depois de uma query falhar (`42501` ou qualquer erro), o Postgres aborta o resto da transação — a PRÓXIMA checagem
falharia só por isso, não pelo motivo certo. `checkDenied()` roda `SAVEPOINT probe` antes de cada tentativa e
`ROLLBACK TO SAVEPOINT probe` no `finally` (sucesso ou erro), isolando cada probe das outras sem precisar de uma
transação nova por item. Útil em qualquer teste/ferramenta que precise encadear "isto tem que falhar, aquilo
também, e aquilo outro também" sem reconectar.

## Dois erros que a própria documentação carregava (encontrados ao escrever o contrato destes scripts)

1. **"`INSERT INTO admin_users ...` com `DATABASE_URL` da API deve falhar"** — verdade até a migração 0017, FALSO
   desde a 0023 (F07, [[project-admin-f07-usuarios]]): o papel restrito ganhou `INSERT`/`UPDATE` em `admin_users`
   de propósito (nunca `DELETE`) para a gestão de usuários do painel. A frase sobreviveu em `docs/publicar-o-backend.md`
   (passo 5 de "Duas credenciais de banco"), `docs/sql/ativar-papel-api.sql` e no checklist de
   `docs/producao-passo-a-passo-dono.md` mesmo depois da 0023 mudar o grant — ninguém tinha voltado a essas três
   páginas operacionais quando fez a mudança de postura (só o contrato e a migração registravam a mudança).
   **Padrão a repetir**: ao reabrir/fechar um privilégio do `vuumbora_api`, `grep -rn "INSERT INTO admin_users\|DELETE FROM
   admin_users\|permission denied" docs/` (ou o privilégio que mudou) ANTES de considerar a tarefa fechada — o teste
   (`runtime-role.test.ts`) é a fonte da verdade, mas a doc operacional não se atualiza sozinha.
2. **"Trocar o `AUTH_PEPPER` invalida as senhas"** — falso: a senha é bcrypt puro
   (`identity-service.ts`/`account-recovery-service.ts`, sem pepper no hash). O pepper (`hmacHex`) só entra em
   código de e-mail (verificação/redefinição), chaves de rate-limit por identificador e o hash de IP da trilha de
   acesso/`bcrypt-origin`. Trocar o pepper de produção invalida CÓDIGO DE E-MAIL PENDENTE (quem está no meio do
   fluxo precisa pedir outro) e a correlação de hashes de IP antigos com os novos na trilha — não desloga ninguém,
   não troca senha de ninguém. Corrigido no checklist de `docs/producao-passo-a-passo-dono.md` (estava trocado com o
   efeito real de `AUTH_JWT_SECRET`, que esse sim desloga todo mundo).

## Teste (`apps/api/test/activate-api-role.test.ts`)

Spawna os dois scripts como processo filho de verdade (mesmo padrão de `migration-runner.test.ts`), nunca importa a
lógica — o contrato é a linha de comando. Prova "nunca imprime a URL dona" com um CANÁRIO: embute uma senha
fictícia na URL dona (`new URL(...).password = 'canario-...'`) e confere que essa string não aparece em stdout/stderr
de nenhum dos dois scripts — funciona porque o cluster de teste usa autenticação `trust` (ignora a senha enviada),
então a conexão autentica mesmo com senha falsa. `ALTER ROLE ... LOGIN` é atributo de CLUSTER (não por banco): o
`after()` devolve `vuumbora_api` a `NOLOGIN PASSWORD NULL` para não vazar estado entre execuções da suíte.

Ver [[feedback-testes-e-edicao-armadilhas-s1]] para a armadilha de locale/encoding do Postgres local desta tarefa
(initdb sem `-E UTF8 --locale=C` nasce WIN1252 nesta máquina e quebra `migration-runner.test.ts`).

## CI vermelho: canário de senha falsa só funciona com auth `trust`

Primeira versão do teste "nunca ecoa a URL dona" inventava uma senha FALSA (canário) e a embutia na URL dona antes
de passar a `ativar-papel-api.mjs` — funcionava no meu Postgres local (`-A trust`, que ignora qualquer senha
enviada), mas o Postgres do CI exige senha real (`md5`/`scram-sha-256`): `28P01` (senha inválida) ao autenticar com
o canário. **Correção**: nunca inventar credencial para um teste de autenticação de verdade — usar a MESMA
`OWNER_DATABASE_URL` real do ambiente (a que a suíte inteira já usa) e provar "não vaza" conferindo que a saída não
contém a URL inteira, a senha isolada (se houver) e o par `usuário:senha@`/`usuário@`. Validado rodando o arquivo
contra um cluster criado com `initdb -A scram-sha-256 --pwfile=<arquivo> -E UTF8 --locale=C` (não `trust`) — mesmo
padrão de ambiente descartável do resto desta tarefa, só troca o método de autenticação. **Padrão a repetir**: ao
testar "segredo nunca aparece na saída", ou o segredo é gerado pelo PRÓPRIO código em teste (aí um valor fixo serve
de canário), ou é uma credencial de autenticação externa — nesse caso o canário tem de autenticar de verdade no
ambiente de CI, o que normalmente significa usar a credencial real, não inventar uma.

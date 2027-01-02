# Backup e restauração do Postgres

Escrito em 21/11/2026 (Vulcano). Estado: **scripts prontos e restauração provada
em Postgres local; nada foi ligado em produção ainda.** A ativação é a seção 5
e depende do painel do Easypanel (ação do dono).

**Atualização 01/12/2026:** `BACKUP_PASSPHRASE` virou obrigatória de fato.
Antes, sem ela o script só avisava e seguia gravando o dump **sem cifra**
(achado da auditoria de segurança, I-4). Agora `backup-postgres.sh` e
`entrypoint.sh` recusam rodar sem a variável — nenhum arquivo sai do servidor
sem cifra. Como a ativação em produção (seção 5) nunca foi concluída, não
existe backup real gerado sem cifra em algum destino; o risco era só o de um
primeiro backup real sair aberto quando o serviço fosse ligado.

**Atualização 01/01/2027:** a cópia agora leva as **permissões** do banco. Antes elas ficavam de fora: os dados voltavam,
mas o papel restrito da API perdia o acesso e funções reservadas ficavam abertas a qualquer papel. O ensaio só
comparava contagem de linhas e por isso passava; agora compara também quem pode o quê (265 objetos, idênticos) e
reprova se faltar. Ensaio refeito em Postgres 18 local com as 63 migrações.

**Atualização 02/01/2027 (Vega):** nasceu o **serviço novo** (`apps/backup`, docs/contrato-admin-backup.md),
controlado pelo painel (dono liga/configura, Google Drive conectado por OAuth — sem mexer em Ambiente no
Easypanel): chave de segredo própria do serviço, fila de pedidos, histórico, catálogo de arquivos, retenção que
nunca apaga o mais novo, e transição automática com a rotina antiga (abaixo, seção "Rotina antiga x rotina nova").
Tudo isto foi **provado com Postgres 18 local e a migração real `0069`** (contagem de linha por tabela idêntica,
documentos byte-a-byte idênticos, `chaves.json` restaurado, chave errada/arquivo truncado/arquivo adulterado
recusados, transição legado⇄novo sem duplicar cópia no mesmo dia, índice único de pedido por tipo, `ON DELETE
SET NULL` de `backup_files`→`backup_requests.file_id` respeitado). **Não testado** (sem Docker nesta máquina): a
imagem `scripts/backup/Dockerfile` não foi construída de verdade — só conferida por leitura e pelo
`check:docker-context`. O painel (rotas `/v1/admin/settings/backup/*` e a tela em `apps/admin`) **ainda não
existe**: por enquanto o único jeito de mandar um pedido (`run`, `connect`, ...) é inserir direto em
`backup_requests` pelo banco — ver "Contrato da fila" abaixo.

## Por que existe

O banco `vuumbora` guarda candidaturas de motoristas e a lista de espera: dado
pessoal (LGPD) que não se recupera pedindo de novo. O volume do Postgres no
mesmo servidor **não é backup**: o mesmo disco, o mesmo provedor, a mesma conta.
A cópia tem de sair do servidor, todo dia, cifrada.

## O que foi feito

| Peça | Arquivo | Função |
|---|---|---|
| Backup | `scripts/backup/backup-postgres.sh` | `pg_dump` -> confere que o dump lê de volta -> cifra (AES-256) -> envia para fora -> apaga o que passou da retenção -> avisa o monitor |
| Restauração | `scripts/backup/restore-postgres.sh` | decifra e restaura num banco **vazio**; recusa banco com tabelas, a menos que `FORCE=1` |
| Ensaio | `scripts/backup/drill-restore.sh` | migrações reais + dados sintéticos -> backup -> restauração -> **compara contagem de linhas de todas as tabelas** |
| Agendamento | `scripts/backup/Dockerfile` + `entrypoint.sh` | serviço `vuumbora-backup`: processo Node (`apps/backup`) em primeiro plano, diário às 06:00 UTC (03:00 em Natal) — **não tem mais `crond`**, ver "Rotina antiga x rotina nova" |
| Serviço novo (painel) | `apps/backup` | agendador, fila de pedidos, cópia/conferência cifrada, Google Drive por OAuth, retenção — docs/contrato-admin-backup.md |
| Abrir `.vbk` sem o serviço | `scripts/backup/abrir-copia.mjs` | decifra e extrai um `.vbk` (banco, documentos, `chaves.json`) só com Node, sem instalar nada do workspace |
| CI | job `backup-drill` em `.github/workflows/ci.yml` | repete o ensaio em todo PR e **toda segunda-feira**, para o procedimento não apodrecer em silêncio |

## Prova (medida em 21/11/2026, PostgreSQL 18.1 local, porta isolada)

Comando: `ADMIN_URL=postgres://postgres:***@localhost:<porta>/postgres sh scripts/backup/drill-restore.sh`

Contagem de linhas, idêntica antes (origem) e depois (restaurado), em **todas**
as 17 tabelas de `public` das migrações 0001 a 0013 (inclui `schema_migrations`,
com 13 linhas, o que garante que o backend restaurado não reaplica migração):

| Tabela | Antes | Depois |
|---|---|---|
| waitlist_signups | 20000 | 20000 |
| driver_applications | 5000 | 5000 |
| schema_migrations | 13 | 13 |
| as outras 14 (admin_*, accounts, account_*, access_log, devices, login_attempts, refresh_token*) | 0 | 0 |

Tempos: dump + verificação + cifra e restauração levaram **cerca de 1 s cada**;
o ensaio completo (criar bancos, aplicar as 13 migrações, semear 25 mil linhas,
backup, restauração, comparação) levou **10 s**. Na primeira rodada, 25 mil
linhas viraram um arquivo cifrado de 714 KB.

Atenção: as migrações 0010 a 0013 ainda não estavam commitadas quando o ensaio
rodou; a prova vale para o conjunto que estava no disco. O CI repete a prova em
cada commit.

Também provado, de propósito (caminhos de falha):

- restaurar por cima de banco com tabela: **recusado**, código 1;
- senha de cifra errada: falha na decifragem e **o destino fica intocado** (0 tabelas);
- banco de origem inexistente: backup **falha**, não deixa arquivo parcial.

## Prova em produção (02/01/2027)

Serviço `vuumbora-backup` no ar. Primeira cópia: 520.448 bytes cifrados, 10 s do dump ao Google Drive. O arquivo baixado
**do Drive** era idêntico ao local e foi restaurado em 1 s num Postgres temporário dentro do próprio contêiner (apagado
depois): 79 tabelas e 456 linhas, com a mesma contagem em cada tabela do banco oficial.

Ainda **não** provado: a execução agendada das 06:00 UTC (a primeira é em 03/01/2027), a retenção de 14 dias no Drive e o
aviso de falha (`HEALTHCHECK_URL` não configurada: hoje, se a cópia parar, ninguém é avisado). Fotos e documentos dos
motoristas (volume `documentos`) **não** entram nesta cópia.

## Comandos

Backup manual (precisa de `pg_dump` 18 ou mais novo; a imagem do serviço já traz):

```sh
DATABASE_URL='postgres://usuario:senha@host:5432/vuumbora' \
BACKUP_DIR=./backups BACKUP_PASSPHRASE='a-frase-guardada-no-cofre' \
sh scripts/backup/backup-postgres.sh
```

Restaurar num banco novo (o destino **tem de existir e estar vazio**):

```sh
psql "$ADMIN_URL" -c 'create database vuumbora_restaurado'
TARGET_DATABASE_URL='postgres://usuario:senha@host:5432/vuumbora_restaurado' \
BACKUP_PASSPHRASE='a-frase-guardada-no-cofre' \
sh scripts/backup/restore-postgres.sh backups/vuumbora-AAAAMMDDTHHMMSSZ.dump.enc
```

Sem cifra (arquivo `.dump`), omita `BACKUP_PASSPHRASE`. Baixar do destino externo:
pelo próprio Google Drive, pasta `vuumbora-backups/postgres`.

Ensaio completo, quando quiser reconferir:

```sh
ADMIN_URL='postgres://postgres:senha@localhost:5432/postgres' sh scripts/backup/drill-restore.sh
```

## Desastre: banco de produção perdido

1. Pare o `vuumbora-backend` (ele criaria um banco vazio no boot e esconderia o problema).
2. Recrie o serviço `vuumbora-banco` se preciso e crie o banco `vuumbora` vazio.
3. Baixe o backup mais recente do destino externo e rode a restauração acima, com
   `TARGET_DATABASE_URL` apontando para o banco novo.
4. Num servidor Postgres novo, rode `node scripts/ativar-papel-api.mjs` (senha nova do papel restrito) e ponha a URL que
   ele imprime no backend e no trabalhador: senha de papel não mora no banco, então não vem no backup.
5. Suba o backend: ele vê `schema_migrations` restaurada e aplica só o que faltar.
6. Confira `GET /healthz` e a contagem de candidaturas
   (`npm run driver-applications:export --workspace @vuumbora/api`, ou `select count(*)`).

Perda máxima: até 24 h de candidaturas (frequência diária). Se isso passar a doer,
o passo seguinte é arquivamento contínuo (WAL), não só aumentar a frequência do dump.

## O que guardar fora do servidor, além do dump

Sem estes dois itens um backup perfeito não restaura o sistema:

- **`BACKUP_PASSPHRASE`**: sem ela os arquivos cifrados são lixo. Guarde num
  gerenciador de senhas do dono, **fora** do Easypanel.
- **`ADMIN_TOTP_ENCRYPTION_KEY`**: cifra os segredos 2FA dentro do banco. Perder
  ou trocar a chave invalida o 2FA de todos os admins (o código da API avisa).
  Guarde junto da frase acima.

## Chave de assinatura: configurar e trocar

O serviço só obedece a configuração assinada pelo servidor (docs/contrato-admin-backup.md, §"Assinatura").
Ele sabe quem é o servidor pela variável `BACKUP_SIGNER_FINGERPRINT`, uma impressão que não é segredo.

**Configurar (uma vez):**
1. No console do contêiner da API: `node scripts/impressao-assinatura.mjs`. Sai uma linha de 64 caracteres.
2. Cole em `BACKUP_SIGNER_FINGERPRINT`, na aba Ambiente do `vuumbora-backup`, e implante.

**Depois de trocar `ADMIN_TOTP_ENCRYPTION_KEY`** (isso também invalida o 2FA dos administradores):
1. Repita os dois passos acima.
2. No painel, em Configurações > Backup, preencha de novo as credenciais do Google (com a chave secreta) e
   gere uma chave de backup nova. O que foi assinado com a chave anterior é descartado de propósito.

**Depois de restaurar um banco antigo**, o serviço pode recusar a configuração por ser mais velha que a
última que ele aceitou (`settings_untrusted`). Salve as credenciais e gere a chave de novo no painel.

## Rotina antiga x rotina nova (transição)

O container `vuumbora-backup` tem **um processo só** (`apps/backup`, `src/scheduler.ts`) decidindo, a cada
"tick" (padrão 15 s), qual das duas rotinas roda — nunca as duas, nunca nenhuma por engano:

| Situação | O que roda |
|---|---|
| Nada configurado no painel ainda (`backup_settings` incompleta) | **rotina antiga**: o mesmo `backup-postgres.sh` de sempre, na mesma hora (06:00 UTC), só que chamado pelo processo Node em vez do `crond` |
| Painel configurado (Drive conectado, chave de backup definida) **e ligado** | **rotina nova**: dump -> pacote `.vbk` cifrado -> Google Drive (OAuth) -> retenção -> conferência periódica |
| O dono já ativou a rotina nova um dia e depois **desligou** | **nenhuma das duas** — decisão explícita dele; ligar de novo no painel |

Reinício do container no meio de uma cópia: o processo que sobe marca qualquer `backup_requests`/`backup_runs`
que tenha ficado em `running` como falho (não há como ser dele, que acabou de nascer) e **não** faz uma segunda
cópia no mesmo dia (o agendador olha o histórico real em `backup_runs`, não um relógio em memória). Provado em
`apps/backup/test/orchestration.integration.test.ts` com dois `schedulerTick` simulando dois "boots" na mesma
janela do dia.

## Contrato da fila (`backup_requests`) — enquanto o painel não manda pedido sozinho

A migração `0069` criou a fila, mas as rotas do painel (`/v1/admin/settings/backup/*`) ainda não existem. Até lá,
forçar um pedido é inserir direto (com um `admin_users.id` válido em `requested_by`):

```sql
insert into backup_requests (kind, requested_by) values ('run', '<uuid de um admin>');
-- kind: 'run' (cópia agora) | 'verify' | 'test_connection' | 'connect' | 'disconnect' | 'refresh_files'
-- 'connect' precisa de payload_sealed com {code, redirectUri, mac} lacrado para a chave pública
-- publicada em backup_service.public_key (ver docs/contrato-admin-backup.md, "Segredos"). O `mac` só
-- quem tem a chave de assinatura (derivada de ADMIN_TOTP_ENCRYPTION_KEY, fora do banco) consegue
-- calcular — ver "Assinatura" no contrato. Um INSERT direto, sem o `mac` certo, é processado e falha
-- com error_code = 'settings_untrusted' (o serviço recusa abrir o código sem uma assinatura válida).
```

O serviço drena a fila a cada tick (até 50 pedidos por rodada) e grava o resultado em `result`/`error_code`.
Só existe **um** pedido aberto por `kind` por vez (índice único em `backup_requests`); um segundo pedido do
mesmo tipo antes do primeiro terminar é recusado pelo próprio banco (`23505`).

## Restaurar banco, documentos e chaves a partir de um `.vbk`

Um `.vbk` (gerado pela rotina nova, formato em `apps/backup/src/backup-crypto.ts`) tem **tudo** que a rotina
antiga não levava: o dump do banco, os documentos dos motoristas (se a cópia incluiu) e `chaves.json` (a
`ADMIN_TOTP_ENCRYPTION_KEY` do momento da cópia — sem ela, 2FA/SMTP dos admins não voltam a funcionar depois de
uma restauração total).

1. **Pegue a chave de backup.** Ela fica lacrada em `backup_settings.backup_key_sealed`; só o serviço (com a
   chave privada dele) abre. Sem acesso ao serviço/banco, não tem como abrir um `.vbk` — é por isso que existe,
   de propósito, sem "chave mestra" nenhuma.
2. **Abra o arquivo**, só com Node, sem instalar nada do workspace:

   ```sh
   node scripts/backup/abrir-copia.mjs vuumbora-AAAAMMDDTHHMMSSZ.vbk <chave-em-base64url> ./restaurado
   ```

   Recusa (com mensagem clara, sem criar nada na pasta de destino) se a chave estiver errada, o arquivo estiver
   cortado ou tiver sido alterado — o mesmo formato que `apps/backup/test/backup-crypto.test.ts` testa.
3. **Restaure o banco** (destino vazio, como na rotina antiga):

   ```sh
   pg_restore --no-owner --clean --if-exists -d "$DATABASE_URL" ./restaurado/banco.dump
   ```
4. **Documentos**: se a cópia incluiu (`manifesto.json.documentsIncluded`), `./restaurado/documentos/` é a
   árvore inteira, idêntica (conferido byte a byte por SHA-256 no teste de integração) — copie para o volume de
   documentos do servidor novo.
5. **Chaves**: `./restaurado/chaves.json` tem `serverMasterKey` — é o valor que vai na variável
   `ADMIN_TOTP_ENCRYPTION_KEY` do `apps/api` novo. Sem isto, todo 2FA de admin cadastrado antes da perda fica
   inválido (a API avisa, mas não tem como recuperar sem este valor).

Prova real (Postgres 18 local, migração `0069` aplicada, banco com 87 tabelas): cópia -> `abrir-copia.mjs` ->
`pg_restore --list` leu o dump de volta (1015 entradas) -> `chaves.json` abriu com o valor exato que foi
gravado. **Não testado**: restaurar documentos de verdade (o ensaio rodou sem pasta de documentos) e a
restauração completa ponta a ponta num servidor novo de produção.

## 5. Ativar em produção (ações do dono, no painel do Easypanel)

**Ação do dono**, projeto `vuumbora`:

Destino escolhido pelo dono em 02/01/2027: **Google Drive** (o Cloudflare R2 pede cartão).

1. **Autorizar o Drive.** Copiar antes a **URL de Ligação Interna** do `vuumbora-banco` (aba Credenciais): o comando a
   confere e recusa a do papel restrito, que não lê o banco inteiro. No projeto `vuumbora-backup` do Google Cloud: ativar a Google Drive API e criar um cliente OAuth do tipo
   **App para computador**; baixar o JSON dele. Na máquina do dono:
   `node scripts/backup/autorizar-google-drive.mjs "<arquivo.json>"`. Apagar o JSON depois.
   - O acesso pedido é `drive.file`: a cópia só enxerga a pasta `vuumbora-backups`, que ela mesma cria.
   - O app no Google tem de estar **Em produção**: em "Teste" a autorização vence em 7 dias e a cópia para em silêncio.
   - Trocar o cliente OAuth faz a cópia deixar de ver os arquivos antigos (e a retenção deixa de apagá-los).
   - Conta de serviço não serve: não tem espaço próprio no Drive.
2. **Monitor do backup.** Em healthchecks.io (gratuito) crie um check com período
   de 1 dia e tolerância de 3 h; copie a URL de ping.
3. **Novo serviço do tipo App**, nome `vuumbora-backup`:
   - Fonte: Github, `InnovareCode/VuumBora`, `main`; Dockerfile `scripts/backup/Dockerfile`;
     contexto de build = raiz do repositório.
   - Aba Ambiente (nunca no repositório):

   | Variável | Valor |
   |---|---|
   | todas, inclusive `DATABASE_URL` | o comando do passo 1 copia de uma vez; apagar o que houver na aba e colar |
   | `HEALTHCHECK_URL` | opcional: a URL do passo 2 |

   - Aba Volumes: monte um volume em `/backups` (cópia local de 14 dias).
   - Sem domínio e sem porta: este serviço não recebe tráfego.
4. **Prove o primeiro backup.** Desde 02/01/2027 não existe mais `BACKUP_ON_START` (o `crond` saiu do
   container — ver "Rotina antiga x rotina nova"): o primeiro backup sai sozinho às 06:00 UTC. Para provar
   na hora sem esperar, insira um pedido manual na fila (ver "Contrato da fila") ou espere o horário; nos
   logs do serviço deve aparecer `copy_pipeline.success`/`[backup] ok: vuumbora-....dump.enc`, o arquivo deve
   estar no destino (Drive, ou local em `/backups` na rotina antiga), e o healthchecks.io deve marcar verde.
5. **Primeira restauração de verdade**, num Postgres que não seja o de produção
   (a sua máquina serve): baixe o arquivo do Drive e rode o passo "Restaurar num
   banco novo". Backup que nunca foi restaurado é esperança, não backup.

Rotina daqui para frente: o monitor avisa se um dia o backup não chegar; **a cada
trimestre** repita o passo 5 para provar que a cadeia ainda funciona.

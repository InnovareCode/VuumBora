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
| Agendamento | `scripts/backup/Dockerfile` + `entrypoint.sh` | serviço `vuumbora-backup`: cron interno, diário às 06:00 UTC (03:00 em Natal) |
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
4. **Prove o primeiro backup:** ao subir, `BACKUP_ON_START=1` roda um backup na
   hora. Nos logs do serviço deve aparecer `[backup] ok: vuumbora-....dump.enc`;
   o arquivo deve estar no Drive; o healthchecks.io deve marcar verde.
   Depois **troque `BACKUP_ON_START` para `0`**.
5. **Primeira restauração de verdade**, num Postgres que não seja o de produção
   (a sua máquina serve): baixe o arquivo do Drive e rode o passo "Restaurar num
   banco novo". Backup que nunca foi restaurado é esperança, não backup.

Rotina daqui para frente: o monitor avisa se um dia o backup não chegar; **a cada
trimestre** repita o passo 5 para provar que a cadeia ainda funciona.

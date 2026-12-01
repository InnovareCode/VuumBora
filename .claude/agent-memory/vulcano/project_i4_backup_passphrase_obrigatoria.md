---
name: project_i4_backup_passphrase_obrigatoria
description: Achado I-4 do Órion (backup sem cifra quando BACKUP_PASSPHRASE vazia) corrigido em 01/12/2026; e o quirk de PGCLIENTENCODING no Windows que mascarava a prova local do drill.
metadata:
  type: project
---

Fechei o item 2 do achado I-4 (ver [[vuumbora-ci-e-backup]]): `scripts/backup/backup-postgres.sh`
só avisava e seguia gravando dump sem cifra quando `BACKUP_PASSPHRASE` vinha vazia. Virou
`: "${BACKUP_PASSPHRASE:?...}"` — recusa e não cria arquivo nenhum. Mesmo guard em
`scripts/backup/entrypoint.sh` (falha já na subida do contêiner, não só quando o cron disparar
de madrugada). `docs/backup-e-restauracao.md` ganhou nota datada explicando a mudança.

- **Não existe backup real sem cifra em algum destino hoje**: a ativação em produção
  (seção 5 do doc, serviço `vuumbora-backup` no Easypanel) nunca foi concluída pelo dono
  (confirmado por `PROGRESSO.md` linha 138 e pela própria seção 5, que descreve isso como
  pendência). O risco era o do *primeiro* backup real sair aberto quando o serviço fosse
  ligado, não um arquivo já vazado.
- Nenhuma rotina automática chama o script hoje (sem cron/serviço ativo); o único consumidor
  é `scripts/backup/drill-restore.sh`, que já sempre passa `BACKUP_PASSPHRASE="senha-de-ensaio"`
  — não precisou de ajuste.
- **Provei o caminho feliz de verdade**, não só li o código: subi Postgres 18 local
  (`C:\Program Files\PostgreSQL\18\bin`, `initdb` + `pg_ctl` em porta isolada) e rodei
  `drill-restore.sh` (migrações reais -> backup cifrado -> restauração -> contagem de linhas
  idêntica em todas as tabelas) e também o caminho de recusa (sem a variável, código 1, zero
  arquivo criado).
- **Achado novo, só deste ambiente**: rodar `drill-restore.sh` local no Windows com stdout/stderr
  do loop de migrações redirecionados para `/dev/null` falha na migração 0011 com
  `caractere ... 0x81 na codificação "WIN1252" não tem equivalente em UTF8`. Causa: o `psql`
  do cliente Windows decide o `client_encoding` pelo codepage do console quando a saída é um
  terminal, e cai para WIN1252 quando a saída é redirecionada para um arquivo/`/dev/null`.
  **Não é bug do script nem de produção** (container roda `postgres:18-alpine`, Linux, UTF8
  nativo; o job `backup-drill` do CI roda em `ubuntu-24.04` e não tem esse problema). Para
  reproduzir o drill localmente no Windows, exportar `PGCLIENTENCODING=UTF8` antes de rodar.

---
name: project_f05c_adiantar_sem_dono
description: F05c (01/12/2026) — ao vasculhar o que faltava, achei que quase tudo já estava escrito em sessões anteriores (ativar-papel-api.mjs, conferir-papel-api.mjs, gerar-segredos.ps1, verificar-pos-deploy.mjs, publish-legal.mjs); o que faltava de verdade eram dois achados específicos do Órion (M3-D1) sem ferramenta.
metadata:
  type: project
---

Missão parada 212h esperando o dono. Pedido: separar o que a equipe adianta do que só ele faz, e devolver lista curta.

**Achado-chave: a maior parte do trabalho de scripts/documentação do F05c já existia** de sessões passadas
(`vuumbora-deploy-easypanel`, `vuumbora-guias-legal-bcrypt-eas`, `vuumbora-ci-e-backup`) — não refazer do zero,
sempre ler [[vuumbora-ci-e-backup]] e `docs/publicar-o-backend.md`/`docs/producao-passo-a-passo-dono.md` primeiro
(ambos enormes, centenas de linhas, já cobrem segredos, papel restrito, SMTP e textos legais em detalhe). O que
realmente faltava eram dois achados pontuais da revisão M3-D1 do Órion (`docs/privado/revisao-seguranca-m3-d1.md`,
I-4), citados em `docs/cronograma.md` linha 124 mas sem ferramenta nenhuma:

1. **`log_error_verbosity = terse`** — é `PGC_SUSET` (só superusuário Postgres muda; qualquer sessão pode `SHOW`).
   Criei `apps/api/scripts/configurar-log-error-verbosity.mjs`: sem `--aplicar` só confere (qualquer credencial);
   com `--aplicar` e `MIGRATION_DATABASE_URL` tenta `ALTER SYSTEM SET` + `pg_reload_conf()` — se a credencial dona
   não for de fato superusuário no Postgres gerenciado do Easypanel, cai em `42501` e o script instrui o caminho
   manual (config customizada do serviço + reiniciar). Não pude provar qual dos dois casos é o do Easypanel do dono
   (sem acesso); documentei os dois caminhos.
2. **`BACKUP_PASSPHRASE` obrigatória** (hoje é opcional em `scripts/backup/backup-postgres.sh`, só avisa) — essa
   mudança é código em `scripts/backup/`, **fora da zona** que me foi dada (`apps/api/scripts/`, `docs/`,
   `tools/producao/`). Não toquei; registrei como pendência de código para a próxima sessão de Vulcano/Vega, e
   separei do que o dono confere hoje (só preencher a variável quando o serviço `vuumbora-backup` existir).

**Script novo sem precedente no projeto:** `tools/producao/verificar-dns-email.mjs` — SPF/DMARC por DNS puro
(`node:dns/promises`, zero dependência), DKIM opcional com seletor do provedor como argumento. Testado contra
`google.com` de verdade (SPF e DMARC OK, DKIM avisa pedindo seletor) antes de entregar — não assumir que resolveTxt
funciona sem rodar contra um domínio real.

**Lição de processo:** antes de "adiantar tudo", vale 15-20 min só lendo a documentação de infra já escrita — o
risco real numa missão "parada há dias" é reescrever o que já está pronto, não a falta de trabalho em si. O ganho
desta sessão foi achar os DOIS furos reais (log_error_verbosity, DNS de e-mail), não reescrever o resto.

Entregável final: `docs/f05c-o-que-falta-do-dono.md` — tabela de 6 linhas, cada uma com onde e quanto tempo, sem
reexplicar o projeto (ele já sabe). Itens 1-5 não dependem do 6 (textos jurídicos com o advogado); só o 6 trava o
cadastro dos apps.

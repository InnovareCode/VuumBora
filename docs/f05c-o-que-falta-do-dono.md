# F05c — o que falta, só seu

Escrito em 01/12/2026 (Vulcano). A equipe deixou pronto tudo que podia: scripts, verificação
pós-deploy, variáveis de exemplo, ordem exata dos cliques. Os roteiros completos (com cada comando
e cada tela) estão em `docs/producao-passo-a-passo-dono.md` e `docs/publicar-o-backend.md` — esta
lista é só o que falta e onde ir.

| # | O que fazer | Onde | Tempo |
|---|---|---|---|
| 1 | Gerar os 3 segredos (`AUTH_PEPPER`, `AUTH_JWT_SECRET`, `ADMIN_TOTP_ENCRYPTION_KEY`) e colar no ambiente | seu PC: `tools/producao/gerar-segredos.ps1` → Easypanel, `vuumbora-backend` > Ambiente | ~10 min |
| 2 | No mesmo deploy, ativar o papel restrito do banco: `ativar-papel-api.mjs` → `conferir-papel-api.mjs` (tudo `OK`) → trocar `DATABASE_URL` pela URL impressa → `RUN_MIGRATIONS_ON_BOOT=false` | Console do `vuumbora-backend` (Easypanel) | ~15 min |
| 3 | Pedir `log_error_verbosity = terse` no Postgres de produção | `vuumbora-banco`: config. customizada do Easypanel, ou `node scripts/configurar-log-error-verbosity.mjs --aplicar` com a credencial dona | ~5 min |
| 4 | Confirmar que `BACKUP_PASSPHRASE` está preenchida no `vuumbora-backup` (se o serviço já existe) | Easypanel, `vuumbora-backup` > Ambiente | ~5 min |
| 5 | Configurar o SMTP do domínio e confirmar SPF/DKIM/DMARC | painel admin > Configurações > E-mail; conferir com `node tools/producao/verificar-dns-email.mjs vuumbora.com.br [seletor]` | ~20-30 min |
| 6 | Revisar e aprovar os 3 textos jurídicos com o advogado (`docs/juridico/*`) — depois a equipe hospeda e publica | você + advogado | tempo do advogado + ~15 min seus |

**Total seu, sem contar o advogado: cerca de 1 hora.** Itens 1 a 5 não precisam do item 6 (podem sair
já); o item 6 é o único que trava o cadastro dos apps.

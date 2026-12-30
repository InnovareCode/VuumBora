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

> **30/12/2026, fim do dia, conferido no contêiner de produção:** itens 1 e 3 FEITOS. Os três segredos foram trocados
> (`AUTH_PEPPER`, `AUTH_JWT_SECRET`, `ADMIN_TOTP_ENCRYPTION_KEY`), o 2FA do dono foi refeito com códigos de recuperação
> novos e `log_error_verbosity` está em `terse`. **Item 5 FEITO:** senha do SMTP salva de novo, teste
> enviado e entregue às 16h16, com SPF, DKIM (seletor `s20261203692`) e DMARC publicados. O teste falhou antes porque o servidor
> de e-mail tinha bloqueado o endereço da máquina por causa de outro sistema que roda nela; o bloqueio foi removido e pode
> voltar enquanto aquele sistema não for corrigido. Às 16h53 um teste para o
> Gmail chegou na caixa de entrada, e a API e o painel publicados mostram a resposta exata do servidor quando o envio falha.
> Seguem abertos os itens 4 e 6. A nota abaixo é da
> manhã do mesmo dia.

> **30/12/2026, medido em produção:** item 2 FEITO; item 5 FEITO (SMTP salvo e envio de teste aceito em 03/12, SPF e DMARC
> publicados; DKIM não conferido, falta o seletor); HTTPS do painel FEITO (certificado válido). Seguem abertos: item 1,
> item 3 (`log_error_verbosity` ainda é `default`), item 4 (não existe serviço de backup) e item 6 (nenhum texto legal publicado).

> **29/12/2026: o item 2 está FEITO**, conferido no contêiner de produção (18 de 18). A nota abaixo o dava como feito em 27/11, mas a conferência mostrou que não estava; foi concluído em 29/12.

> ## ⚠️ Esta tabela estava DESATUALIZADA — conferido em 04/12/2026
>
> O diário de produção (`producao-passo-a-passo-dono.md`, linha 636) registra que em **27/11/2026**
> já foram feitos: **papel restrito `vuumbora_api` ativo e conferido**, **`RUN_MIGRATIONS_ON_BOOT=false`**,
> migrações aplicadas, credencial dona guardada, e **`AUTH_PEPPER` trocado**. Ou seja, o **item 2
> inteiro** desta tabela e um terço do item 1 já estavam prontos havia uma semana, e a lista continuou
> cobrando por eles. Quem for cobrar esta lista, confira o diário antes.
>
> **Correção técnica do que esta lista fazia supor:** trocar o `AUTH_PEPPER` **não invalida senha**
> (o hash é bcrypt puro — conferido em `apps/api/src/services/identity-service.ts`). Ele invalida
> código de e-mail **pendente** e a correlação de hashes de IP na trilha de acesso. Quem invalida o
> 2FA e a senha do SMTP salva é a `ADMIN_TOTP_ENCRYPTION_KEY`.
>
> ## Estado real em 04/12/2026, e a decisão do dono
>
> | Segredo | Estado | |
> |---|---|---|
> | `AUTH_PEPPER` | ✅ trocado em 27/11 | nada a fazer |
> | `AUTH_JWT_SECRET` | ⚠️ "provavelmente trocado", nunca conferido | trocar por via das dúvidas (custo: derruba sessões) |
> | `ADMIN_TOTP_ENCRYPTION_KEY` | 🔴 **ainda é o antigo, que passou por uma conversa em 22/11** | trocar |
>
> **O dono adiou, pela SEGUNDA vez** (a primeira foi em 27/11), com as mesmas palavras: *"depois
> troco, não precisamos nos preocupar com isso agora, pois ainda estamos em fase de
> desenvolvimento"*. **Decisão dele, e defensável**: com banco de teste e sem usuário real, o que a
> chave vazada abre é o 2FA de administradores de teste e uma senha de SMTP que ainda nem está
> configurada.
>
> **O que NÃO fica registrado como resolvido, e por quê:** o item não está resolvido, está
> **adiado**. A diferença importa no dia em que alguém ler esta lista procurando o que falta. A
> condição que o próprio adiamento carrega: **trocar antes de o primeiro usuário real se cadastrar**
> — porque a partir daí a chave antiga deixa de proteger dado de teste e passa a proteger gente.
> Enquanto o cadastro responde 503 por desenho, não há pressa; no minuto em que ele abrir, há.

**Total seu, sem contar o advogado: cerca de 1 hora.** Itens 1 a 5 não precisam do item 6 (podem sair
já); o item 6 é o único que trava o cadastro dos apps.

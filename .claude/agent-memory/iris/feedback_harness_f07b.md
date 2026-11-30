---
name: feedback-harness-f07b
description: Armadilhas de ambiente e de script da QA do F07b (22/11/2026) — tokens.css gitignorado, ALTER ROLE WITH LOGIN pro papel restrito, waitForURL com SPA, "Ver desativados" escondendo linha, desativar nunca pede TOTP, anti-replay de TOTP entre múltiplos scripts, two_factor_not_enrolled só via fixture
metadata:
  type: feedback
---

Contexto: [[project-f07b-qa-reprovado]].

**`npx vite` direto (sem `npm run dev`) quebra com "Can't resolve './tokens.css'".** O admin gera
`src/styles/tokens.css` via `scripts/generate-tokens-css.mjs` (chamado pelo `predev`/`dev` do `package.json`,
arquivo GITIGNORADO). Rodar `vite` puro numa cópia nova pula essa geração. **Receita:** `node
scripts/generate-tokens-css.mjs` antes de subir o vite manualmente, sempre que não usar `npm run dev` literal.

**O papel de runtime (`vuumbora_api`) nasce `NOLOGIN` de propósito (migração 0012/0017) — login/senha são
responsabilidade da INFRA, não da migração.** `server.ts` fica preso em "esperando o banco responder" por 60s e
morre com "role ... não tem permissão para entrar" se você só apontar `DATABASE_URL` pro papel sem dar login.
**Receita:** `ALTER ROLE vuumbora_api WITH LOGIN PASSWORD '...'` manualmente após migrar, ANTES de subir a API.

**`page.waitForURL('**/')` nunca resolve após um login de SPA — a rota pós-login não é `/`.** O admin redireciona
pra `/driver-applications` (primeira rota do nav), não `/`. Usar regex tolerante (`/\/(driver-applications|users)?$/`)
ou esperar por um elemento da tela em vez de uma URL específica.

**A lista de usuários esconde contas desativadas por padrão (`includeDeactivated=false`).** Depois de
desativar/reativar alguém, o `tr` daquela pessoa SOME da lista se você não marcar o checkbox "Ver desativados"
antes de checar o status — parece que a ação falhou quando na verdade só não está visível.

**Desativar NUNCA pede TOTP, nem pra alvo `dono`** (`ToggleActiveDialog`, `requireCode={false}` fixo) — só
REATIVAR pede, e só quando o ALVO já é `dono`. Fácil confundir com o padrão de criar/promover (que pede código
quando o NOVO papel é dono/financeiro).

**Desativar um `dono` com `deleteAdminSessionsExcept` mata TODAS as sessões antigas dele, inclusive o
`storageState` salvo antes** — mesmo depois de reativado, o cookie salvo não volta a funcionar; precisa logar de
novo pra ter uma sessão fresca. Vale pra qualquer `storageState` que você tenha salvo de um admin que foi alvo de
desativação ou troca de papel no meio da passada.

**Anti-replay de TOTP entre vários scripts manuais (não só dentro de um só) exige estado persistido.** Gerar o
código "do passo atual" (offset 0) duas vezes dentro da mesma janela de 30s pro MESMO admin colide com o passo já
usado por uma chamada ANTERIOR (de outro script, outro processo). Resolvido com um arquivo JSON
(`totp-last-step.json`) que guarda o último passo usado por admin e, se o passo atual ainda não avançou, DORME
até o relógio real cruzar pra um passo novo — nunca usa deslocamento fixo (`+1`, `+2`...), que só funciona se
tempo real suficiente já passou.

**`two_factor_not_enrolled` (do ATOR) é estruturalmente inalcançável só pela UI.** Login força
`enrollment_required` sempre que o papel exige 2FA e não há confirmação — então um dono NUNCA tem sessão sem TOTP
confirmado. Única forma honesta: logar normalmente pela UI (sessão de verdade), DEPOIS zerar
`admin_totp.confirmed_at` via SQL no banco descartável, testar a ação, e restaurar o valor exato depois. Deixar
isso explícito no veredito evita a próxima passada tentar achar um caminho de UI que não existe.

**A corrida de `reactivate` x `trocar papel` no MESMO alvo não produz `concurrent_update` como esperado — produz
`invalid_second_factor`.** Tentei 22 vezes (12 simultâneo via `Promise.allSettled`, 10 dando à reativação uma
saída na frente) e a troca de papel sempre comitou antes da PRIMEIRA leitura (`current.role`) da reativação — o
gate da reativação já vê o papel novo (`dono`) e rejeita por falta de código (que a TELA nunca pediu, decidiu com
o papel antigo). É um resultado DIFERENTE do esperado, também seguro, mas vale documentar pra não repetir a
mesma tentativa do zero na próxima passada — ou tentar atrasar propositalmente o commit da troca de papel (só em
ambiente de teste) pra abrir a janela certa.

**CSRF token é só em memória (nunca em `storageState`/localStorage) — isso é intencional, não bug.** Cada novo
`browser.newContext({storageState})` precisa deixar o app chamar `/me` sozinho (basta `page.goto` numa rota
autenticada) antes de qualquer mutação; não dá pra extrair o token do arquivo de estado salvo.

**`DATABASE_URL` da SUÍTE OFICIAL (`npm test`) precisa ser uma conexão de DONO, não o papel restrito
`vuumbora_api`.** Diferente de rodar o SERVIDOR manualmente pra QA de navegador (aí sim o certo é `vuumbora_api`,
igual produção) — a suíte usa a MESMA `DATABASE_URL` tanto pra migrar quanto pros hooks de reset entre testes
(`legal-kit.ts` faz `SET LOCAL session_replication_role = replica` pra truncar com cascata sem disparar
trigger), e isso exige privilégio de dono. Com o papel restrito, todo arquivo de teste falha de cara com
"permissão negada ao definir parâmetro session_replication_role" (42501) — parece que TUDO quebrou, mas é só
a `DATABASE_URL` errada pra ESTE uso específico. Também não adianta tentar `?options=-c role=vuumbora_api`
(SET ROLE na sessão inteira): isso rebaixa a conexão do mesmo jeito que logar como o papel restrito direto,
porque não existe `RESET ROLE` no meio do caminho — dá exatamente o mesmo erro. **Receita:** `DATABASE_URL` =
`MIGRATION_DATABASE_URL` = a credencial dona, só pra rodar `npm test`; troque pra `vuumbora_api` de verdade só
quando for subir a API pra testar pela tela.

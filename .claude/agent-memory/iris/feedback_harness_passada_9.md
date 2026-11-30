---
name: feedback-harness-passada-9
description: Armadilhas do meu próprio script de QA via HTTP real na passada 9 (e no delta e8d1a7c) — ADMIN_LOGIN_RATE_LIMIT_MAX padrão derruba script com muitos logins, seedTotp esquecido confunde "enrollment_required" com bug, path certo é /settings/email, disco quase cheio, anti-replay de TOTP é por admin não por propósito, nunca editar o .env que a suíte lê, provar deadlock numa camada mais baixa quando HTTP não reproduz
metadata:
  type: feedback
---

Contexto: [[project-s1-passada-9-qa]].

**`ADMIN_LOGIN_RATE_LIMIT_MAX` padrão (5 por 15 min) derruba qualquer script que cria+loga várias contas em
sequência rápida.** A suíte automatizada já contorna isso (`process.env['ADMIN_LOGIN_RATE_LIMIT_MAX'] = '1000'` em
`helpers/setup.ts`) — ao montar um harness MANUAL contra um servidor real (fora da suíte), bati nisso na primeira
rodada: o 6º login da mesma sessão de script já veio `429`, e como meu código só tratava `200`/`401`
explicitamente, o `429` vazava sem cookie, e tudo que vinha depois parecia "401 unauthorized" em cascata — um
monte de FAIL que não eram bugs do produto, eram rate limit do MEU próprio script. **Receita:** ao escrever um
.env próprio para testar manualmente (fora do harness oficial), já subir `ADMIN_LOGIN_RATE_LIMIT_MAX=1000` de
cara, do mesmo jeito que a suíte faz.

**Progressive delay (M-3, por par conta+IP) também pega SEU PRÓPRIO script, mesmo com senha certa.** Se você
testa "senha errada" (de propósito) e, no PASSO SEGUINTE, volta a usar a MESMA conta com a senha certa quase na
mesma hora, o pedido certo também pode receber `423 account_locked` — "até com a senha certa" é o comportamento
documentado (ver suíte, A-1/I-6). Não é bug, é o atraso progressivo fazendo o trabalho dele. **Receita:** isolar o
teste de "senha errada" numa conta DESCARTÁVEL que você nunca mais usa depois, nunca reaproveitar a conta
principal do resto do roteiro logo depois de testar uma senha errada nela.

**Papel que exige 2FA (`dono`/`financeiro`) sem `admin_totp` semeado não dá erro — dá `enrollment_required`, um
fluxo DIFERENTE do `second_factor_required`.** Se o seu helper de login só sabe fazer o passo de VERIFICAR um
código (`/2fa/verify`), ele quebra com `401 challenge_invalid` ao tentar isso num desafio de ENROLAMENTO. A causa
raiz é simples (esqueci de chamar `seedTotp` para aquele admin específico), mas o sintoma (401 inesperado) engana
— sempre confirmar que TODO admin de papel `dono`/`financeiro` criado no script tem uma linha em `admin_totp` com
`confirmed_at` preenchido, antes de tentar logar com ele.

**O caminho da configuração de e-mail é `/settings/email`, não `/email-settings`.** `admin-email-settings-route.ts`
registra `app.get('/settings/email', ...)` — o nome do ARQUIVO sugere o path errado. Confirmar sempre pelo
`grep -n "app\.\(get\|post\)("` no arquivo da rota, nunca adivinhar pelo nome do módulo.

**Disco quase cheio por scratchpad acumulado de sessões antigas.** Várias pastas de passadas anteriores
(`node_modules` completos do monorepo, repetidos) ficaram no mesmo diretório de scratchpad por sessões que não se
limparam no fim. Isso derrubou um `cp` do Node 22 a meio caminho com "No space left on device", quando na
verdade havia ~10GB livres — só não estavam livres NA HORA. **Receita:** `df -h` do disco do scratchpad ANTES de
montar qualquer ambiente pesado; se estiver perto de 100%, baixar o Node fresco via `curl` em vez de confiar em
cópia residual (mais rápido que depurar por que faltou espaço no meio de uma cópia).

**Para provar serialização "último dono ativo" sob concorrência, a forma que convence é "mesmo ator, dois
alvos" (ataca a mesma trava `FOR UPDATE` que cobre TODAS as linhas de dono ativo), não "dois atores, cada um
no alvo do outro"** — a segunda forma pode parecer segura só porque a sessão de um lado morre por efeito
colateral (o outro já revogou as sessões dele), sem nunca testar a serialização de verdade entre transações de
alvos diferentes.

**(Delta e8d1a7c) Anti-replay do TOTP é POR ADMIN, não por propósito da chamada.** Se o helper de login faz o
2FA completo (consome o passo TOTP atual) e, segundos depois, o MESMO admin precisa de um código de step-up
numa mutação (criar/promover/reativar dono ou financeiro), gerar "o código de agora" de novo bate no MESMO
passo que o login já consumiu — rejeitado como reuso (`invalid_second_factor`), mesmo com o segredo certo.
**Receita:** gerar o código do passo SEGUINTE (`totpStep(Date.now()) + 1`) para o step-up que vem logo depois de
um login do mesmo admin; a janela de tolerância do servidor (±1 passo) aceita.

**(Delta e8d1a7c) Nunca editar o `.env` que a suíte oficial lê para destravar um script manual.** Subi
`GLOBAL_RATE_LIMIT_MAX=100000` no `.env` da cópia pra destravar um script meu de depuração (martelava rotas sem
cota). Isso vazou pra próxima rodada do `npm test` (o processo lê o `.env` no boot) e derrubou 6 testes que
dependem do limite global PADRÃO (100/min) apertar de verdade — pareceu regressão, era contaminação do meu
próprio ambiente. **Receita:** arquivo de ambiente SEPARADO para scripts manuais, ou rodar a suíte sempre ANTES
de qualquer edição exploratória no `.env`, nunca depois "só esta vez".

**(Delta e8d1a7c) Quando um timing de corrida não reproduz pela via natural (HTTP), provar o mecanismo numa
camada mais baixa é mais honesto do que insistir em mais rodadas.** Tentei forçar um deadlock de Postgres (duas
transações travando o alvo próprio primeiro, depois o conjunto inteiro em ordem cruzada) por HTTP em ~160
rodadas, 4 construções diferentes, sem nunca conseguir — a janela é real mas estreita demais pra esta máquina.
Em vez de só registrar "não reproduzi", montei duas conexões `pg.Client` cruas fazendo exatamente a mesma
sequência de locks manualmente (sem depender de timing de rede/Node) — e ISSO produziu o deadlock de verdade
(`40P01`) na hora. Combinado com a leitura do código (o `catch` certo) e o teste de unidade da própria autora
(erro injetado), isso é uma prova completa sem nunca ter visto o sintoma fim-a-fim.

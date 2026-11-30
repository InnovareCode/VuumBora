---
name: project-s1-passada-9-qa
description: Passada 9 de QA no SHA f3a208c (fatia/f07, 22/11/2026) — APROVADO com ressalvas; gestão de usuários/papéis provada contra API real como vuumbora_api; aprovação/recusa de candidatura teve sua PRIMEIRA QA própria (da9db50 nunca tinha); 4 achados do Órion confirmados/registrados sem reprovar; DELTA e8d1a7c (correção) depois conferido — APROVADO, 3 dos 4 pontos confirmados ao vivo, o 4º (deadlock→409) confirmado por prova de SQL real + leitura + teste da Vega, não ao vivo via HTTP
metadata:
  type: project
---

Veredito completo: `docs/veredito-iris-s1-passada-9.md`. Complementa [[project-s1-passada-7-qa]] e
[[feedback-harness-passada-7]] — mesma receita de ambiente (PG 18 local, Node 22 do CI, cópia limpa via `git
archive`), com uma faixa de porta PRÓPRIA (**5480–5489**, usei 5481) porque outra Íris fazia a passada 8 em paralelo
na 5470–5479 — rodar duas QAs simultâneas no mesmo projeto exige isso.

**Resultado: APROVADO com ressalvas.** CI verde (run 45049720867, head_sha = exatamente f3a208c, 4/4 jobs). Suíte
472/472 em DUAS execuções completas (bancos novos, cópia limpa). Testei contra a API REAL (servidor HTTP de
verdade, `fetch`, não `app.inject`), rodando conectada como `vuumbora_api` (`options=-c role=vuumbora_api`,
migrada antes com `MIGRATION_DATABASE_URL` separado — é assim que `server.ts` exige em produção, e ele BORRA essa
variável do `process.env` depois de migrar).

**Achado mais importante do método, não do produto:** a rota de aprovação/recusa de candidatura de motorista
(`/v1/admin/driver-applications/:id/{approve,reject}`, nascida em `da9db50`) **nunca teve nenhum arquivo de teste
automatizado dedicado no repositório** — confirmei grepando "approve"/"reject" em `apps/api/test/*.test.ts`, zero
resultado. A única validação que eu tinha feita antes (20/11/2026, registrada em
[[project-admin-v0-aprovar-recusar-revalidado]]) foi manual, por `curl`, numa época em que o CORS segregado ainda
não estava pronto. Fiz a QA de verdade agora: caminho feliz, replay de idempotência, transição inválida, 404,
motivo curto, header ausente, e a concorrência real (aprovar-vs-recusar simultâneos na MESMA candidatura — um 200,
um 409, exatamente 1 linha de auditoria). **Pendência que deixei registrada:** recomendar à Vega um arquivo de
teste permanente para essa rota, para ela nunca mais ficar sem cobertura própria no repo.

**Concorrência do "último dono ativo" — duas formas, a segunda é a que realmente importa:**
1. Cruzada (A desativa B, B desativa A, cada um com a PRÓPRIA sessão): nunca os dois 200, mas o "lado perdedor"
   pode cair por SESSÃO invalidada (efeito colateral) antes de chegar à regra de negócio — ainda seguro, mas não
   prova a serialização de verdade.
2. **Mesmo ator, dois alvos** (ataca `countOtherActiveOwners`, que trava TODAS as linhas de dono ativo, não só o
   alvo — é isso que torna a operação segura entre ALVOS DIFERENTES): um único ator dispara ao mesmo tempo
   "desativar a mim mesmo" e "desativar o único outro dono ativo". 5 rodadas, par de donos reconstruído do zero em
   cada uma: nunca os dois 200, sempre sobra exatamente 1. **Esta é a forma que realmente prova a serialização
   cross-row — a forma 1 pode passar "por sorte" mesmo com um bug de serialização, se a sessão cair primeiro.**

**Os 4 achados do Órion (mensagem do Atlas no meio da passada) — verificados, não bloquearam o veredito:**
1. `/auth/activate` tem oráculo de tempo mensurável (e-mail existe: mediana ~2.5ms; não existe: ~2.0ms; 40
   amostras cada) — bate com a leitura do código (e-mail existente segue até `consumeEnrollmentToken` antes do
   400; inexistente retorna logo após `findAdminByEmail` nulo).
2. Trocar papel NÃO derruba sessão do alvo — confirmado por teste direto (mesmo cookie antigo continua
   autenticando, e já reflete o papel NOVO ao vivo, sem reautenticação).
3. Criar/promover para dono/financeiro e reativar dono só pedem senha, nunca TOTP — confirmado por leitura
   (`gatePassword` só chama `reauthenticateAdmin` com senha, em TODAS as mutações, sem distinção de papel alvo).
4. Deadlock (duas transações travando o alvo próprio primeiro, depois o conjunto inteiro em ordem cruzada) viraria
   500 sem tratamento — **tentei reproduzir de propósito, 40 rodadas com 3 donos ativos, não consegui forçar o
   500** (a janela de timing do Node single-thread raramente alinha as duas transações na ordem exata que
   deadlocka). Confirmei por leitura que `app.ts` não trata `40P01`/`deadlock_detected` no `setErrorHandler` —
   risco real, só não observado ao vivo nesta máquina. **Lição:** "não reproduzi" não é "não existe" quando a
   causa é uma janela de corrida estreita — a leitura de código continua sendo prova válida do risco.

**Imprevisto de ambiente (vale para toda passada futura):** o disco `C:` chegou a ~100% de uso no meio do trabalho
(scratchpad acumulado de sessões antigas — vários `node_modules` completos de monorepo, de passadas que não se
limparam). Um `cp` do Node 22 falhou a meio caminho por isso. **Antes de montar o ambiente, checar `df -h` do
disco onde o scratchpad mora** — se estiver children perto de 100%, baixar o Node fresco (`curl` de
`nodejs.org/dist`, ~35MB) é mais confiável que reaproveitar cópia residual de passada antiga, que pode já ter sido
limpa (ou estar sendo limpa por outro processo) sem aviso.

Ver também [[feedback-harness-passada-9]] (armadilhas específicas do script de QA desta passada — rate limit do
login, seedTotp esquecido, path certo de `/settings/email`).

## Delta `e8d1a7c` (mesmo dia, correção da Vega sobre os 4 achados acima)

**Resultado: APROVADO.** Veredito completo na seção "Delta e8d1a7c" do mesmo arquivo de veredito. Os pontos 1, 2
e 3 confirmados AO VIVO contra a API real (medição de tempo repetida, sessão derrubada por teste direto, 13 casos
de senha+TOTP). O ponto 4 (deadlock → `409 concurrent_update`) **não reproduzi de ponta a ponta via HTTP** — mesma
limitação de antes E depois do fix (~160 rodadas, 4 construções diferentes, nunca um 500 nem um 409 por essa
causa). Em vez de ficar só em "não consegui", provei em duas camadas: (a) duas conexões `pg.Client` cruas,
travando os alvos na ordem cruzada manualmente (sem depender de timing de HTTP), REALMENTE produziram
`error.code === '40P01'` — o cenário é genuíno neste schema, não teórico; (b) a suíte da Vega injeta um `40P01`
sintético via um `pool` decorado e confirma que `deactivateAdminUser` devolve `{kind:'retry'}` sem alterar nada no
banco. **Lição method: quando um bug de timing não reproduz pela via natural (HTTP), provar o mecanismo numa
camada mais baixa (SQL direto) é mais honesto do que insistir em mais rodadas — e mais forte do que só ler o
código.**

**Armadilha nova, grave o suficiente para repetir:** o anti-replay do TOTP (`admin_totp.last_used_step`) é POR
ADMIN, não por propósito da chamada — se o mesmo admin LOGOU (consumindo o passo TOTP atual na verificação do
2FA do login) e, segundos depois, uma mutação do MESMO admin também pede um código TOTP (step-up), gerar o código
"atual" de novo bate exatamente no passo já consumido pelo login e é rejeitado como reuso. Resolvido gerando o
código do PASSO SEGUINTE (`totpStep(Date.now()) + 1`) para chamadas de step-up que vêm logo depois de um login —
a janela de tolerância do servidor (±1 passo) aceita.

**Armadilha de harness que custou uma rodada inteira da suíte:** editei o `.env` da minha cópia
(`GLOBAL_RATE_LIMIT_MAX=100000`) para destravar um script MEU de depuração (que martelava rotas rapidamente), e
isso vazou para a rodada seguinte da suíte oficial (`npm test` lê o MESMO `.env` no boot do processo), derrubando
6 testes que dependem do limite global PADRÃO (100/min) apertar de verdade. Não foi regressão — foi o `.env`
contaminado. **Receita: nunca editar o `.env` que a suíte lê para destravar um script manual; usar um arquivo de
ambiente separado, ou rodar a suíte ANTES de qualquer edição exploratória no `.env` da cópia.**

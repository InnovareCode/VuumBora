---
name: project-s1-passada-7-qa
description: Passada 7 de QA no SHA 8d7232c (fatia/f11, 22/11/2026) — APROVADO com ressalvas; delete-account e retenção provados de ponta a ponta; mutante M8 (bcrypt do admin) sobrevive; 4 das 7 formas do portão continuam vivas (já documentado)
metadata:
  type: project
---

Veredito completo: `docs/veredito-iris-s1-passada-7.md`. Complementa [[project-s1-passada-6-qa]] e
[[feedback-harness-passada-6]] (mesmas receitas de ambiente valeram sem mudança: PG 18 local na 5470, Node 22 do CI
num diretório próprio, `git archive` + `npm ci` numa cópia, mutação só na cópia com backup/diff antes de seguir).

**Resultado: APROVADO com ressalvas.** CI verde (run 45040737350, 4/4 jobs, 2 min 6 s). Suíte da API 454/454 em
DUAS execuções completas (banco novo e o mesmo banco). `POST /v1/auth/delete-account` provado de ponta a ponta
(espera progressiva PRÓPRIA por par conta+IP, revogação de TODAS as sessões, anonimização com `account_consents`/
`access_log` intactos, idempotência e concorrência real via `Promise.all` no banco, rodando como o papel restrito
`vuumbora_api`). Retenção de 180 dias provada na fronteira exata (181 dias apaga, 179 fica) pras três tabelas
(`access_log`, `driver_applications`, `waitlist_signups`). IP fora de `/v1/auth` vai só hash de 16 hex, nunca claro.
F01-M1 isola `legal/current` e `/me` do balde de sessão nos dois sentidos.

**Achado que vale lembrar (Q7, não bloqueia):** quando uma fatia promete "os mutantes M5, M6, M8 morrem", não dar
por certo pelo nome do teste — mutar de verdade cada um. M5 e M6 (login/cadastro bypassando o pool do bcrypt) morrem
na hora porque a rede estática (`bcrypt-static-scope.test.ts`) varre por ARQUIVO que importa `bcryptjs`, e esses dois
vivem num arquivo hoje limpo. **M8 (login do admin) sobrevive**: `admin-auth-service.ts` já importa `bcryptjs`
legitimamente (hash descartável do boot), então um bypass do pool bem ali não acrescenta import novo e a rede
estática não vê. A rede dinâmica (`bcrypt-ceiling.test.ts`, rajada com custo real) também não vê, porque a conta de
teste do admin usa custo baixo e o login dela não fica sob carga sustentada na mesma janela medida — rodei a suíte
completa (454/454) duas vezes com o mutante aplicado e o resultado foi IDÊNTICO ao original. **Lição:** "a rede
estática pega qualquer import novo" só vale enquanto o arquivo mutado não tiver NENHUM motivo legítimo pra importar
a mesma biblioteca; arquivo com import já permitido por outro motivo é ponto cego — prova por chamada, não por
arquivo, ou força a rajada a usar custo real também nesse caminho.

**As 7 formas escondidas do portão de aceite (`consent-gate-coverage.test.ts`):** reconstruir as 7 da passada 5
(`docs/veredito-iris-s1-passada-5.md`, seção 3) num app Fastify isolado com a função `requireAccount` real é rápido
e reaproveitável — ver [[feedback-harness-passada-7]] para os detalhes de como montar sem erro de validação do
Fastify. Confirmado: a 2ª sondagem (corpo/consulta/parâmetro genéricos válidos) desta fatia mata as 3 formas que
dependiam de `schema` do Fastify; as outras 4 (código de recusa diferente, 403, portão "de mentira" por nome, portão
escondido em rota isenta) continuam vivas — mas isso já está escrito no comentário do próprio teste como limitação
conhecida, não é achado novo: ao reproduzir, confira o comentário do arquivo ANTES de reportar como achado, pode já
estar documentado.

**O HEAD andou** (`f2a4472` → `65dd212` em `main`; a `fatia/f11` continua 1 commit acima de `f2a4472`): os 2 commits
novos só tocam `docs/` e `tools/qualidade-tela` — `git diff 8d7232c..origin/main -- apps packages` não mostra
regressão (só o que a fatia tem e o main ainda não, por não estar integrada).

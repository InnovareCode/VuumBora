---
name: project-f07b-qa-reprovado
description: QA da tela de usuários/papéis do painel (F07b, 22/11/2026) — 1ª passada REPROVADA (bfba646) por password_invalid 401 em vez de 403 em admin-user-route.ts; reconferência no mesmo dia APROVADA sobre bfba646+ef181bf, fix confirmado pela suíte oficial (494/494) e pela tela nas 4 rotas de step-up
metadata:
  type: project
---

Veredito completo: `docs/veredito-iris-f07b.md`. Candidato `bfba646` (`fatia/f07b`) sobre `main` (`4ae190b`, já
com backend F07 em `7687c00`/`e8d1a7c`). Merge limpo, sem conflito (29 arquivos, só `apps/admin/`).

**Motivo da reprovação:** `apps/api/src/routes/admin-user-route.ts:80-81` manda **401** pra `password_invalid` em
QUALQUER step-up da tela de Usuários (criar/desativar/reativar/trocar papel). O `client.ts` do admin só trata
`password_invalid` como tal em **403** (igual ao resto do painel, via `sendFactorFailure` em
`admin-auth-http.ts:119-121`) — um 401 cai no fallback genérico `unauthorized`, que dispara `clearCsrfToken()` +
logout global. Resultado: dono erra a PRÓPRIA senha por engano numa ação rotineira e é expulso do painel inteiro,
em vez de ver "Senha incorreta" no campo. 100% reproduzível (não é corrida), confirmado por log de rede ao vivo.
O teste automatizado (`admin-user-management.test.ts:93-97`) **codifica o 401 como certo** — por isso CI verde
(4/4) não pega: só uma QA que bate a TELA DE VERDADE contra o status HTTP (não só o `code` do corpo) encontra
isto. Fix: trocar pra 403 na rota + no teste (ver veredito pra detalhe linha a linha).

**Tudo mais do pedido foi provado ao vivo** (ver [[feedback-harness-f07b]] pras armadilhas de ambiente):
423 account_locked, 400 activation_token_invalid, os 4 conflitos (email_taken, last_owner nos dois sentidos,
two_factor_not_enrolled via fixture de SQL justificada — estruturalmente inalcançável só por UI —,
concurrent_update NÃO reproduzido ao vivo apesar de 22 tentativas em duas estratégias, mas tem teste automatizado
pro caminho de deadlock), fluxo completo de `/activate` (sem 2FA e com 2FA + QR real + initialEnrollmentToken
pulando o campo), matriz de step-up (desativar nunca pede código, reativar só se alvo é dono, trocar papel só se
NOVO papel é dono/financeiro), "Usuários" só pro dono (nos dois sentidos), e os validadores falha-fechado (208
combinações de lixo em 13 funções reais, zero aceitas, zero exceções, + 1 injeção ao vivo via `page.route()`).

**Achado de método, não de produto:** a corrida de `reactivate` (papel do alvo mudando entre a leitura do gate e
o lock, em `admin-user-service.ts`) não produz `concurrent_update` na prática — a troca de papel concorrente
sistematicamente vence ANTES da primeira leitura da reativação (22/22 rodadas, duas estratégias de disparo:
simultâneo e com cabeça de largada pra reativação), resultando em `invalid_second_factor` (a tela nunca pediu
código, decidiu com o papel antigo) em vez do banner "tente de novo". Sem teste automatizado pra este caminho
específico (só o de deadlock tem, linha 369-421 do arquivo de teste). Não bloqueou o veredito sozinho, registrado
como pendência.

**Reconferência (mesmo dia) — APROVADO.** Fix na branch `fatia/f07-senha403-v2` (`ef181bf`, sobre `main`
`670b120`): `admin-user-route.ts` agora manda 403; o teste (`admin-user-management.test.ts`) agora bate as
QUATRO rotas de step-up, cada uma com um dono NOVO (pra não cair na espera progressiva entre rotas — a mesma
armadilha que eu mesma só evitei usando `clearLock()`/admin novo por teste). CI da branch do fix: verde 4/4
(conferido pela API pública do GitHub). Montei cópia limpa (`main` `394a0d6` + `fatia/f07-senha403-v2` +
`fatia/f07b`), rodei a suíte oficial de verdade (não só confiei no CI): 494/494, 0 falha. Pela tela, nas quatro
rotas (criar/desativar/reativar/trocar papel), senha errada agora mostra "Senha incorreta" com sessão intacta, e
insistir mostra 423 tratado — nunca mais desloga. Veredito final: `docs/veredito-iris-f07b.md`, seção
"Reconferência".

Ver também [[feedback-harness-f07b]].

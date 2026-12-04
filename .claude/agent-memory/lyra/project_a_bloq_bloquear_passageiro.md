---
name: project_a_bloq_bloquear_passageiro
description: Metade de TELA do A-BLOQ (bloquear/desbloquear passageiro no painel) — onde a ação mora sem lista de passageiros, e o que ficou de fora.
metadata:
  type: project
---

Servidor pronto no commit `18bbbad` (`apps/api/src/routes/admin-passenger-route.ts`,
`services/passenger-moderation-service.ts`). Front entregue sem lista de passageiros — não existe
hoje — então a ação mora direto em `apps/admin/src/pages/TripDetailPage.tsx`, na seção "Pessoas", ao
lado do `CopyButton` do ID do passageiro (único ponto do painel de onde a equipe já sai com o ID em
mãos). Dois botões sempre visíveis para `dono`/`operacao` (`canOperateTrips`, reaproveitado — mesma
matriz do serviço): "Bloquear passageiro" e "Desbloquear passageiro". Sem saber o estado atual (a
rota de corrida não devolve se a conta está bloqueada), as duas ficam disponíveis e o servidor decide
— nunca um toggle fingindo saber o estado.

**Por que não um `ConfirmDialog` genérico com reason opcional:** bloquear exige motivo (10-500,
textarea) igual `SuspendDriverDialog`; desbloquear não pede nada (reversível, sem registro de
motivo no contrato). Dois componentes dedicados em `apps/admin/src/components/passengers/`
(`BlockPassengerDialog.tsx`, `UnblockPassengerDialog.tsx`), não um genérico parametrizado — mais
simples que ramificar um componente em dois modos bem diferentes.

**O aviso crítico (corrida cancelada + sessões derrubadas) vai no CORPO do diálogo**, banner
vermelho (`role="alert"`, `bg-danger-fill`) logo abaixo do título — não num hint pequeno de rodapé.
Pedido explícito do briefing, e medido (390 px) que o botão "Confirmar bloqueio" continua dentro da
dobra mesmo com o banner.

**Mock honesto, não só 200 fictício** (ver [[feedback_mockbadge_honestidade_por_modo]]): bloquear em
modo mock CANCELA de verdade a corrida ativa do mesmo passageiro na mesma lista que `AdminTripPort`
mostra — `adminTripMock.ts` ganhou `createMockAdminTripHandle` (porta + gancho
`cancelActiveTripForPassenger`), e `index.ts` liga os dois mocks à MESMA lista de corridas. Provado
por Playwright: bloquear no diálogo troca o pill da corrida para "Cancelada" e acrescenta o evento
"Em andamento → Cancelada" na linha do tempo, sem reload manual (só o `reload()` que já existia).
Veja [[feedback_handle_pattern_para_mocks_cruzados]].

**Ficou de fora, PENDÊNCIA para quem continuar:**
- Nenhuma lista/busca de passageiro por e-mail ou nome — se o A-BLOQ amadurecer para algo que o
  operador precise achar SEM já estar numa corrida, vai precisar de uma tela própria (ou de busca
  global, se existir uma).
- `403 own_registration` (admin tentando bloquear/desbloquear o próprio cadastro) só existe no
  adaptador HTTP (`client.ts`, `result.ts` — `kind: 'own_registration'`, mensagem "Ninguém decide
  sobre o próprio cadastro."). O mock não reproduz esse caso (não tem conceito de "o admin é a mesma
  pessoa do passageiro") — não dá para provar essa mensagem em `--mode mock`, só contra a API real.
- Medido só em `--mode mock` (sem API admin no ar ainda). Quando `/v1/admin/passengers/*` subir,
  vale reconferir contrato de verdade (nomes de campo, principalmente `cancelledTripId` opcional).

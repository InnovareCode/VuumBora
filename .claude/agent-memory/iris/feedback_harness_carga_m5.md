---
name: feedback-harness-carga-m5
description: Armadilhas construindo o arnês de carga tools/carga-m5 (C8) — presença expira em 30s, auditoria por LEAD precisa de evento de fechamento, backtick em comentário dentro de template SQL quebra o JS
metadata:
  type: feedback
---

Três armadilhas reais, cada uma gerando um FALSO achado até eu provar a causa:

1. **`driver_presence.fix_at` expira em 30s** (`findCandidates`, `dispatch/repository.ts`). Um robô
   motorista que só chama `setAvailabilityPersisted` UMA vez ao ligar para de ser candidato depois de 30s —
   sem refrescar, metade das corridas de uma carga longa ficam "presas" por um motivo que não é bug nenhum,
   é o próprio robô ficando velho. Fix: laço paralelo refrescando a cada ~12s (metade da janela, com
   folga), **independente** do laço principal (que pode estar bloqueado num `sleep` de aceite tardio).

2. **Auditoria por `LEAD(created_at)` precisa do evento de FECHAMENTO, não só do de abertura.** Minha
   primeira versão do A3 (sobreposição de corrida ativa por motorista) filtrava `trip_events` por
   `to_status='driver_assigned'` ANTES de aplicar o `LEAD` — cada corrida só tem UMA linha nesse filtro, o
   `LEAD` nunca vê nada, toda janela parece "aberta para sempre", e a 2ª corrida do MESMO motorista sempre
   acusa sobreposição falsa. Fix: duas CTEs — uma filtrada (que escolhe QUAIS eventos abrem janela), outra
   que busca o PRÓXIMO evento da corrida na tabela INTEIRA (sem o filtro). Corolário: se o arnês avança o
   ciclo da corrida por SQL direto (fora da rota real, só pra liberar o motorista entre rodadas), ele
   PRECISA gravar `trip_events` em cada passo — sem isso, a mesma auditoria acusa falso positivo pelo
   motivo (1).

3. **Backtick dentro de comentário SQL, dentro de um template string JS, termina o template ali mesmo.**
   Escrevi `-- O \`LEAD()\` sobre...` dentro de uma query SQL que por sua vez é um template literal
   `` `...` `` do JS — o backtick do markdown fecha o template antes da hora, e o erro do esbuild ("Expected
   ')' but found...") aponta para um token no MEIO da query, não para o backtick culpado. Em SQL escrito
   dentro de template string, nunca usar crase nos comentários (aspas simples ou nenhuma marcação).

4. **"Os dois perderam" não é "violação" num adversário de corrida com 3º ator.** No adversário "aceite
   duplo em duas conexões" (`Promise.all` com dois `acceptOffer` na mesma oferta), eu contava `oks.length
   !== 1` como violação — mas `oks.length === 0` (NENHum dos dois venceu) é um resultado LEGÍTIMO quando um
   TERCEIRO ator (o cancelamento do passageiro rodando em paralelo, ou a oferta expirando) resolve a oferta
   no meio da corrida dos dois `acceptOffer`. Relatei "2 violações" em 200 pedidos até cruzar com A1-A4
   (0 em tudo) e perceber que era isso — só `oks.length > 1` (os DOIS venceram) é dupla atribuição de
   verdade. Regra geral: em teste de corrida com múltiplos adversários rodando JUNTOS, a classificação de
   "violação" de UM adversário tem de considerar que OUTRO pode legitimamente vencer os dois lados dele.

Ver [[project_c8_arnes_carga_m5_dispatch_self_enqueue]] para o achado de produto (não de ferramenta) que
este arnês revelou, e a correção da 0038 (Vega) — índice da fila ganhou `locked_at IS NULL`, não trocou
`enqueueJob` por `enqueueOrRescheduleJob` (eu sugeri isso, estava errado: move o bug, não resolve, porque o
conflito seria com a MESMA linha que `claimAndRun` marca `done` pelo `id` capturado antes do handler).

---
name: project-portao-sondas-foco-semrede-revalidadas
description: revalidação independente (30/11/2026) das correções do Vulcano nas sondas foco.mjs e sem-rede.mjs que eu tinha reprovado antes — APROVADAS as duas sondas, mas achei um bloqueio novo (teste quebrado no Windows) fora do pedido direto
metadata:
  type: project
---

Trabalho sem commit (30/11/2026): Vulcano corrigiu `foco.mjs`/`anel-utils.mjs` (escala, host, varredura — os 3
defeitos de [[feedback-sonda-semindicador-tres-causas]]) e `sem-rede.mjs` (medir `setOffline` puro ANTES do `change`
sintético, achado `soReageAoChange` — fecha a ressalva de [[feedback-netinfo-web-semrede-nao-chega]]), com dois
autotestes novos (`autoteste-foco.mjs`, `autoteste-semrede.mjs`) cada um com controle negativo (reprova o
comportamento ANTIGO, não só aprova o novo).

**O que revalidei de verdade (não herdei o "rodou e passou"):**
- `autoteste-foco`, `autoteste-semrede`, `autoteste` (geral): os três passam, e os controles negativos do Vulcano
  são reais (reproduzi local: sem a escala o anel desaparece, medido na barra/5º ancestral o anel reprova, com
  armadilha do `elementFromPoint` armada).
- Tentei FURAR a sonda de foco com um caso que o autoteste dele não cobre: botão que só muda a COR DO TEXTO ao
  focar (nenhum anel real), texto quase tocando as 4 bordas. Não furou — a exigência de cobertura nos 4 LADOS ao
  mesmo tempo (não só "algo mudou") é robusta contra esse tipo de isca.
- Rodei `sondas` contra o Metro vivo em duas telas reais (P01 sem `NetworkBanner`, P04-resultados com): P01 sai
  `bannerSemRede=false` nos dois estados (esperado, tela não tem banner — bate com
  [[feedback-netinfo-web-semrede-nao-chega]]); P04-resultados sai `bannerSoComSetOffline=true` e
  `soReageAoChange=false` — ou seja, na tela real o app reage ao `setOffline` PURO (sem ajuda), a correção do DS
  continua de pé e a ferramenta não está mascarando nada.
- Conferi o achado do Vulcano ("input de busca do P04-resultados sem anel de foco") com um script próprio
  (`getComputedStyle` antes/depois do foco, fora da sonda): é um achado REAL de produto, não falso positivo. O
  `RouteInputCard.tsx` (`EditableRow`) destaca o foco só com `backgroundColor: theme.role.input` na linha —
  contraste medido contra o fundo do cartão = **1,21:1** (bem abaixo de 3:1). O campo de busca (origem/destino) fica
  sem indicador de foco visível de teclado.

**Achado novo, FORA do pedido direto, mas bloqueante:** `npm test -w @vuumbora/ui` (é o que o CI roda, não só
`npm run check`) quebra 100% no Windows por causa de `packages/ui/test/useNetworkStatus.test.ts` — ver
[[feedback-registerhooks-file-url-windows]]. `npm run check` da raiz passou limpo (só typecheck, não roda esse
teste).

**Veredito:** as duas sondas (foco e sem-rede) — APROVADAS, dizem a verdade sem ajuda humana, nos testes que fiz.
O conjunto maior (inclui `useNetworkStatus.ts`/`AppShell.tsx`, fora dos "6 arquivos" que o Atlas listou) tem um
bloqueio real que precisa de conserto antes de qualquer commit.

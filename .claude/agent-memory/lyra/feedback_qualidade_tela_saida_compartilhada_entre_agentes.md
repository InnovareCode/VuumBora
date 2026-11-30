---
name: feedback_qualidade_tela_saida_compartilhada_entre_agentes
description: tools/qualidade-tela/.saida/capturas é uma pasta compartilhada (fora do git) — outra Lyra rodando em paralelo (ex. no app do motorista) sobrescreve suas capturas no meio da tarefa. Copie para uma pasta isolada imediatamente após capturar.
metadata:
  type: feedback
---

**Sintoma:** rodei `node cli.mjs capturar --telas P01,P02a,P02b` (passageiro), fui fazer outra
coisa (rodar as sondas) e, ao tentar reabrir os PNGs de P01/P02 pouco depois, a pasta só tinha
`M01`/`M02` (motorista) — nenhum arquivo meu sobrou. Confirmei pelo conteúdo (telas do
motorista que eu não tinha pedido) que outra sessão (outra Lyra, trabalhando em paralelo no
app do motorista, por pedido do Atlas) rodou o mesmo comando e `.saida/capturas` é uma pasta
só, sem namespace por sessão — quem roda por último vence.

**Causa raiz:** `tools/qualidade-tela/.saida/` é local e fora do git (decisão do Vulcano, ver
`docs/qualidade-tela.md`), pensada pra UMA sessão de QA por vez. Com dois agentes rodando a
ferramenta ao mesmo tempo em apps diferentes (mas a mesma árvore de trabalho), ela vira um
recurso compartilhado sem trava.

**Correção prática (não é bug para consertar na ferramenta, é como EU uso ela):** depois de
`capturar`/`sondas`/`lado-a-lado` terminar, copiar na hora os PNGs que preciso para uma pasta
isolada (scratchpad da sessão) ANTES de rodar o próximo comando da ferramenta. Nunca confiar
que `.saida/capturas/<app>/<tela>-*.png` ainda vai estar lá daqui a dois comandos se há
trabalho em paralelo no mesmo repositório.

**Relacionado:** [[feedback_agente_concorrente_edicao_transiente]] (o mesmo princípio —
"reprovação fora do meu limite pode ser outro agente ao vivo, não meu bug" — vale também para
recursos de teste compartilhados, não só para arquivos de código).

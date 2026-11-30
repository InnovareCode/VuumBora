---
name: feedback-sonda-semindicador-tres-causas
description: por que a sonda oficial semIndicadorDeFoco (tools/qualidade-tela/lib/probes/foco.mjs) dá falso em quase todo alvo — três defeitos independentes, isolados por experimento A/B/C/D com as funções da própria ferramenta; corrigir só a escala 2x não muda nada
metadata:
  type: feedback
---

Medido em 27/11/2026 (QA das dívidas do DS, c87ac9b), 4 telas, 25 alvos, chamando `recortarElemento`/`coberturaPorLado`
da ferramenta sem alterá-la:

1. **Escala (a causa que a Lyra apontou, real):** `abrirTela` usa `deviceScaleFactor: 2`; o recorte vem em pixels de
   aparelho e `coberturaPorLado` indexa com o retângulo em pixels CSS. Base e direita caem no meio do alvo.
2. **Host errado (causa dominante, ninguém tinha visto):** o laço que "sobe até 5 níveis procurando borda" termina com
   `host` = 5º ancestral quando nenhum tem borda (o incremento roda antes do teste). Com borda, para no 1º ancestral
   com borda (abas: a barra inteira). Mede o anel em volta de um contêiner grande.
3. **Varredura curta:** `sondaFoco` só acha 1 a 3 alvos por tela (eu achei 2 a 12); o refoco por `elementFromPoint`
   perde o fio.

Resultado: A (como está) 0/25, B (só escala corrigida) 0/25, C (só host = alvo) 0/25, D (os dois) 24/25. Com
`deviceScaleFactor: 1` a sonda inteira continua 100% falsa. **Corrigir só o 2x não resolve.**

**How to apply:** nunca aceitar nem descartar `semIndicadorDeFoco` sem medir. Régua que uso (scratchpad `iris-ds/varredura.mjs`):
Tab real, print inteiro focado e desfocado (DPR 2, coordenada CSS x2), contraste >= 3 numa faixa de +-6 px de cada
borda DO PRÓPRIO alvo, 80% central de cada lado. Limites dela: anel desenhado no wrapper, mais largo que o `<input>`
(campo do código da M08, PasswordInput da M13c), sai com esquerda/direita 0 — conferi por recorte, o anel está
inteiro. E alvo no pé da rolagem a 320 sai com base 0 (o Tab encosta a borda do alvo na borda da rolagem e o
anel, que fica por fora, é cortado) — isso é real, mas é anterior a c87ac9b.
Ver [[project-ds-dividas-c87ac9b-qa]], [[project-portao-onda5-contas-e-historico-qa]].

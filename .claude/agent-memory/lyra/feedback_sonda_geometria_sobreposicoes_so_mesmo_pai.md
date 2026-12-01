---
name: feedback_sonda_geometria_sobreposicoes_so_mesmo_pai
description: A sonda "sobreposicoes" de tools/qualidade-tela/lib/probes/geometria.mjs (G-12) só compara IRMÃOS TOCÁVEIS do MESMO pai — nunca pega "cartão escondido atrás de rodapé fixo", porque o rodapé do AppShell e o conteúdo do ScrollView não são irmãos, e o cartão não é tocável. Por isso existe a sonda nova rodape-fixo.mjs.
metadata:
  type: feedback
---

Achado ao investigar por que os zero `sobreposicoes` reportados pelas sondas padrão (`geometria.mjs`,
`tools/qualidade-tela sondas`) nunca acusaram o bug do cartão "Ganho estimado" atrás do rodapé na M06
(ver [[bug_m06_valor_atras_rodape_320]], os 2 ciclos). Lendo o código da sonda: `sobreposicoes`
(G-12) só compara elementos TOCÁVEIS (`role=button`/`link`, `<button>`, `<a>`, `[tabindex]`) que têm
o MESMO `parentElement` — pensada para pegar dois botões colados, não "conteúdo comum atrás de um
rodapé fixo". Esse bug nunca bateria nesse critério por dois motivos ao mesmo tempo: (1) o
`FooterActions` do `AppShell` é SIBLING do `ScrollView`, não do cartão que ele cobre — árvores
diferentes, nenhum "mesmo pai"; (2) o cartão de valor (`SurfaceRaised`) não tem `role`/`tabindex` —
não é "tocável" pela definição da sonda.

**Além disso**, mesmo se o estado certo fosse medido, o `estados` padrão de cada tela em
`screens.config.mjs` só cobre `ESTADOS.PADRAO`/`ESTADOS.SEM_REDE` — os `devEstado` próprios de cada
tela (`?devEstado=texto-longo`, `erro-rede`, etc.) nunca entram na matriz automática a menos que
alguém rode um script ad hoc (como fiz nos dois ciclos) ou, agora, declare `tela.estadosDev` em
`screens.config.mjs` (campo novo, só a M06 usa por enquanto) para a sonda nova
`rodape-fixo.mjs`/`run-sonda-rodape.mjs` (`cli.mjs sonda-rodape`) cobrir.

**Como aplicar:** se o próximo bug parecer "a sonda devia ter pego isso e não pegou", primeiro
pergunte (a) os dois elementos têm o MESMO pai?, (b) os dois são "tocáveis" pela definição de
`geometria.mjs`?, (c) o ESTADO em que o bug aparece está na lista `estados`/`estadosDev` da tela? Se
qualquer resposta for não, a sonda padrão não cobre — não é "a sonda está quebrada", é escopo
deliberadamente estreito (G-12 foi pensada pra outra coisa). Quando a lacuna for uma PROPRIEDADE que
já voltou mais de uma vez (não um caso isolado), vale escrever uma sonda nova e específica em vez de
alargar `geometria.mjs` pra um critério genérico demais (risco real de inundar sondas de telas que
NUNCA tiveram esse problema com achados de baixo valor — ex.: o `MockBadge` fica atrás do rodapé em
TODA tela a 320px, de propósito, e não deveria disparar a sonda nova; ver a exclusão por nome em
`rodape-fixo.mjs`).

Relacionado: [[bug_m06_valor_atras_rodape_320]], [[bug_qualidade_tela_saida_compartilhada_entre_agentes]].

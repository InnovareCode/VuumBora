---
name: bug_rideroutemap_effect_vazio_e_resize_tardio
description: RideRouteMap.web.tsx (mapbox-gl) teve QUATRO bugs encontrados na mesma fatia (Home P03 + categoria P05, "mapa real", 03/12/2026) quando `points` nasce vazio e chega depois — gate de `points.length===0` num `useEffect([])` que nunca roda de novo; `fitBounds` com o canvas no tamanho de nascença; `map.once('load', apply)` registrado de novo a cada render empilha listeners (1º lançar exceção trava os seguintes); balão sem `maxWidth` colide com a atribuição do Mapbox mesmo trocando de canto.
metadata:
  type: project
---

**Bug 1 — `useEffect(() => {...}, [])` gateado em `points.length===0` nunca tenta de novo.** O efeito que cria
`new mapboxgl.Map(...)` só roda UMA VEZ, no mount. Se `points` (e portanto `containerRef.current`, que só existe na
branch "mapa real" do JSX) estiver vazio nesse exato instante — Home antes da geolocalização resolver, ou
`RouteMapBanner` antes do `devSeed`/trajeto estar pronto — o efeito bail-a (`if (...||points.length===0) return`) e
NUNCA roda de novo quando `points` vira não-vazio num re-render seguinte. Resultado: o `<div>` existe no DOM
(confirmado por `outerHTML`), mas `canvasCount: 0` pra sempre — nenhum `mapboxgl.Map` real nele. Sintoma visual:
card com o fundo da tela liso, nenhum ladrilho, nenhum pino. `/corrida` (A6 original) nunca pegou isso porque ali
`points` já chega pronto no 1º render (dado síncrono da store).

**Correção:** o fallback ("Mapa indisponível") e o efeito de criação passam a depender só de `!token` (igual ao
`PinPickerMap`, que já fazia isso certo). `center` cai pra `[0, 0]` quando `points` ainda está vazio no momento da
criação — provisório, corrigido no mesmo commit do React pelo 2º efeito (`[points, routeLine]`), que roda sempre
que `points` muda, inclusive no mount. Mesmo ajuste no nativo (`RideRouteMap.tsx`): `<Camera>` só aparece quando há
`first` ou `hasLine`, nunca mais um `points[0]!` non-null-assertion que quebraria com array vazio.

**Bug 2 — canvas preso no tamanho de nascença (`fitBounds` jogando pino pra fora da caixa).** Mesmo com o Bug 1
corrigido, um pino aparecia em `yInRoot` MAIOR que a altura do container (ex. 436 num box de 380) — fora da área
visível, cortado pelo `overflow:hidden`. Causa: `mapboxgl.Map` fixa o tamanho do canvas internamente no momento da
construção; se o container ainda não tinha o `minHeight` final nesse instante (plausível com `RouteMapBanner`,
que calcula a altura a partir dos balões), o CSS visualmente estica o `<div>` depois, mas a PROJEÇÃO interna do
mapa continua pensando no tamanho antigo — `fitBounds`/`jumpTo` calculam a câmera certa mas o pino nasce na
posição ERRADA da tela. `map.resize()` (lê o tamanho REAL do container na hora) logo no início de `apply()`
(a função que roda a cada mudança de `points`/`routeLine`, inclusive no mount) resolve — barato, sempre seguro
chamar de mais.

**Como achei isso (nenhum dos dois é visível por `tsc`/teste unitário):** medindo de verdade com Playwright —
script próprio em `scripts/`, reaproveitando `tools/qualidade-tela/lib/{browsers,dev-server,auth-bootstrap}.mjs`
(a ferramenta padrão `capturar` não serve pra isto: a janela de 700ms dela é curta demais pros ladrilhos do
Mapbox, que vêm de rede — ver `[[feedback_medir_expo_web_playwright]]`). `document.querySelectorAll('canvas')`
dentro do testID certo (não `document.body.innerText`, que pode achar o testID de OUTRA tela ainda montada atrás
— a navegação por `garantirSessaoEDestino` passa pela Home antes do destino pedido e ela pode ficar no DOM) foi o
que realmente provou "o mapa existe" vs. "a `<div>` existe". `.mapboxgl-marker` + `getBoundingClientRect()` provou
a posição real de cada pino.

**Atribuição do Mapbox colidindo com UI própria:** o controle nativo (logo + "i", sempre obrigatório, nunca
removível) nasce no inferior-direito por padrão — bateu de frente com o botão "Centralizar no meu local" (Home) e
ficou escondido atrás do balão de destino de ponta-a-ponta (`RouteMapBanner`). Resolvido com `attributionCorner`
(prop nova do `RideRouteMap`, `'bottom-left' | 'top-right'`): Home usa o padrão (`bottom-left`, canto livre),
`RouteMapBanner` pede `'top-right'` (o único canto livre ali — baixo tem o balão, e o de origem é `flex-start`,
não ocupa a direita). No nativo, `logoPosition`/`attributionPosition` (`{bottom,left}`/`{top,right}` em pixels); no
web, `attributionControl:false` + `map.addControl(new AttributionControl({compact:true}), corner)` — o mapbox-gl
agrupa logo+atribuição no mesmo canto via flex automaticamente, não precisa calcular offset dos dois.

**Bug 3 (reprovação do Atlas, mesmo dia) — `map.once('load', apply)` registrado de novo a cada mudança de
`points`/`routeLine`.** A 1ª entrega media OK na minha própria rodada (2 marcadores, rota, enquadramento certo),
mas o Atlas mediu a MESMA tela e viu 0 marcadores, 0 rota, enquadramento genérico — exatamente o estado do
PRIMEIRO render (`points` ainda vazio). Eu NÃO consegui reproduzir a falha dele (5 rodadas seguidas, limpas,
todas OK, antes e depois do conserto abaixo) — então o que seguiu foi endurecer contra a causa mais plausível
pelo padrão do código, não confirmar a causa exata por reprodução. Registro isso explícito para quem ler depois
não achar que a causa foi "provada", só eliminada por design: o efeito `[points, routeLine]` registrava
`map.once('load', apply)` de NOVO toda vez que rodava e o estilo ainda não tinha carregado — em telas como a
`RouteMapBanner`, isso empilha 2-3 listeners `once` (um por render antes do estilo carregar), cada um fechado
sobre o `points`/`routeLine` daquele render. O emissor de eventos do mapbox-gl roda os listeners num `forEach`
simples: se o PRIMEIRO lançar uma exceção (ex. mapa já desmontado numa troca rápida de tela, ou qualquer erro
dentro de `apply`), o `forEach` para ali — os listeners seguintes, com os dados CERTOS, nunca chegam a rodar. O
sintoma bateria exatamente com o que o Atlas viu (preso no estado do 1º listener/render). **Correção:** um único
`map.once('load', ...)` registrado SÓ no efeito de criação (que roda uma vez), lendo os dados mais recentes via
`latestRef` (atualizado a cada render, fora de qualquer efeito) — não existe mais "2º listener" pra empilhar. O
efeito `[points, routeLine]` passou a só agir quando `map.isStyleLoaded()` já é `true` (aplica direto, sem
registrar nada); se ainda não carregou, não faz nada — confia que o único `load` pendente vai pegar o dado mais
recente quando disparar. `apply()` também saiu de dentro do componente: virou `applyRouteState(map, markersRef,
points, routeLine)` no nível do módulo, chamada pelos dois pontos (listener único e efeito de atualização) —
sem duplicar a lógica de marcador/linha/câmera.

**Bug 4 (mesma reprovação) — `attributionCorner="top-right"` resolve a colisão só às vezes.** O balão de ORIGEM
(`RouteMapBanner`, topo) tinha `maxWidth: '100%'` — sem teto, cresce até onde o endereço pedir, dentro da largura
inteira do mapa menos o padding (`EDGE`). O controle de atribuição compacto do Mapbox (logo + "i", canto
superior direito) mede uns 120-130pt — bem mais do que "texto curto não alcança" sugere. Qualquer endereço de
tamanho médio (não precisa ser longo) estica o balão até encostar. **Correção real não é escolher outro canto**
(não existe canto livre: embaixo o balão de destino ocupa ponta-a-ponta) — é reservar a FAIXA à direita no
PRÓPRIO balão: `ATTRIBUTION_RESERVED_WIDTH = 140` e `maxWidth` do balão de origem calculado
(`width - EDGE*2 - ATTRIBUTION_RESERVED_WIDTH`, nunca menor que 160) em vez de `'100%'`. Medido limpo em
390×844 (gap de 54pt entre o balão e a logo) e 320×568 (gap de 50pt, com o endereço quebrando pra 2ª linha e
truncando — comportamento já esperado, ficha P05).

**Como re-medi o Bug 3 (nível de prova: 5 rodadas de ponta a ponta, não 1)** — servidor dev reiniciado do zero a
cada bateria, Playwright headless, `/categoria?devSeed=1` em 390×844 e 320×568, contando
`.mapboxgl-marker`/`canvas` e comparando `getBoundingClientRect()` do balão de origem contra `.mapboxgl-ctrl-attrib`
e `.mapboxgl-ctrl-logo` pra detectar sobreposição por coordenada (não "parece" por screenshot). 5/5 rodadas:
2 marcadores, rota desenhada, enquadramento cobrindo os dois pontos, zero sobreposição. P03 (Home) re-medido nos
dois cenários (`?devLocal=ok` e `?devLocal=negada`): localizado mostra 1 marcador real; negada mostra 0 canvas
(a guarda do Atlas em `HomeMapPreview.tsx`, preservada, intacta).

Relacionado: [[project_a6_mapa_real_corrida_e_destino]] (onde os bugs não apareceram, por quê),
[[bug_tsconfig_sem_lib_dom_document_global]] (mesmo arquivo, outra armadilha), [[feedback_medir_expo_web_playwright]].

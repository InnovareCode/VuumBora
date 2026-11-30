---
name: project-g22-routeinputcard-ring-webkit
description: QA independente do G-22 (RouteInputCard, campo editavel de origem/destino) e do Espaco no ListRow com toggle -- APROVADO, contraste 11,44:1 confirmado por pixel real em WebKit (nao so Chromium)
metadata:
  type: project
---

Pedido do Atlas (30/11/2026): refazer a medicao do G-22 sem herdar o relato da Lyra (useFocusRing no
`EditableRow` do `apps/passenger/src/components/destination/RouteInputCard.tsx`, achado original em
[[project-ds-dividas-c87ac9b-qa]] -- fundo sozinho media 1,21:1).

**Provado por mim:**
- Portao oficial `node tools/qualidade-tela/cli.mjs sondas --telas P03,P04,P05,P06` (Chromium, 4 larguras x
  padrao/sem-rede): `semIndicadorDeFoco: 0` e `contrasteReprovado: 0` em todas as 32 combinacoes.
- A MESMA sonda oficial por pixel (`probes/foco.mjs` via `rodarSondas`), rodada por mim em **WebKit** (nao so
  Chromium -- o portao `cli.mjs sondas` so tem Chromium, ver `lib/run-sondas.mjs`): zero achados tambem, e o
  `<input>` do campo de destino bate 100% de cobertura nos 4 lados (`host: 'ancestral-1'`, `campoDeTexto: true`).
- Numero de contraste pedido pelo Atlas: amostrei o PIXEL REAL do screenshot (nao `getComputedStyle`) com
  `recortarElemento` (`probes/anel-utils.mjs`) comparando focado x desfocado -- **11,44:1** em WebKit, igual ao
  que a Lyra mediu em Chromium. Ver [[feedback-contraste-de-anel-so-por-pixel-real]] para a armadilha que quase
  me deu um numero errado (9,44:1) por inferir o fundo subindo ancestrais via CSS em vez de medir o pixel.
- Os dois avisos do Atlas, confirmados (nao aceitos de bandeja):
  - `<input>`: clique de MOUSE acende o mesmo anel que o Tab (`mouseAcendeAnel: true` na sonda oficial, e
    confirmado por clique real com Playwright) -- comportamento nativo de `:focus-visible` em campo de texto,
    por isso a sonda EXCLUI `campoDeTexto` do achado "anel de mouse" (`probes/foco.mjs` linha ~275). Botao de
    swap (nao-campo) NAO acende com clique de mouse, nos dois motores.
  - `accessibilityState={{disabled}}` em `ButtonCore`/`InputCore`/`LinkButton`/`PinPicker` e MESMO morto no RNW
    0.21 (nenhuma chave de `accessibilityState` e lida por `createDOMProps`, confirmado lendo
    `node_modules/react-native-web/dist/modules/createDOMProps/index.js`), mas e inofensivo: o estado real de
    "disabled" chega ao DOM por um prop FLAT separado (`disabled={!isInteractive}` direto no `Pressable`, que
    TEM tratamento proprio em `exports/Pressable/index.js`: `"aria-disabled": disabled` + `tabIndex: -1`) e
    `aria-busy`/`editable`->`readOnly` tambem sao props flat explicitas, nao vindas do `accessibilityState`.
    Confirmado no DOM real (catalogo dev, WebKit): botao desabilitado tem `aria-disabled="true" disabled=""
    tabindex="-1"`; input bloqueado tem `readonly=""`. So `selected`/`checked`/`busy` SEM um par flat proprio
    (ConsentCheckbox antigo, BottomTabBar, SegmentedControl, StarRating, ListRow switch) e que de fato perdiam
    o estado -- e esses ja foram corrigidos com `aria-*` direto (achados anteriores da Lyra/Iris).
- `ListRow` com `toggle`: `page.keyboard.press(' ')` alterna `aria-checked` (true->false->true) em Chromium E
  WebKit, no catalogo dev (`/catalogo`, `data-testid="catalog-listrow-toggle"`). **Sem uso em producao** --
  `grep -rn "toggle=\{" apps/*/app apps/*/src` so acha os dois `(dev)/catalogo.tsx` (passageiro e motorista).
  Nada para testar "na vida real" alem do catalogo, por ora.
- `npm test -w @vuumbora/ui`: 140/140. `npm run check` (boundaries, docker-context, support-channels, sem-cifra,
  typecheck dos 8 workspaces): exit 0.

**Veredito: APROVADO.** Nada reprovado; nenhuma lacuna nova encontrada alem das ja conhecidas (P05/P06 sem
`accessibilityState` revisado, fora do pedido desta rodada).

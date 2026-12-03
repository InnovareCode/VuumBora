---
name: project_a6_mapa_real_corrida_e_destino
description: A6 (03/12/2026) — Mapbox real (não mais MapPreviewBackground ilustrativo) no PinPicker do passageiro (P04) e nas 3 fases de /corrida (P07-P09), e na M09 do motorista. Componentes RideRouteMap/PinPickerMap, sem DOM lib no tsconfig, marcador de veículo só em modo simulated.
metadata:
  type: project
---

**Pedido do Atlas:** até aqui, `@rnmapbox/maps`/`mapbox-gl` só existiam em `app/(dev)/mapbox-check*`
— nenhuma tela de produto mostrava mapa de verdade. Escopo fechado: passageiro escolher origem/
destino + acompanhar a corrida; motorista só a corrida em andamento (M09). Nada além disso (M07/M08
do motorista e a Home dos dois apps continuam com o placeholder ilustrativo — fora da fatia).

**Regra não-negociável cumprida:** nenhum resultado de Directions/Matrix é armazenado (§2.10.1) —
os mapas novos não chamam Directions/Matrix NENHUMA vez; só exibem pontos (origem/destino/veículo)
que já existiam como dado (real ou mock) em outro lugar. Atribuição: o controle NATIVO do Mapbox GL
JS/`MapView` (logo + "i" no canto) já aparece sozinho em todo mapa embutido — não precisa do
`MapboxAttribution` manual (`packages/ui`, usado só onde NÃO há mapa, P05/P06).

**Componentes novos (por app, NÃO em `packages/ui`):**
- `apps/passenger/src/components/destination/PinPickerMap.tsx`+`.web.tsx` — mapa com a `Camera`/
  `Map` centrada em `center`; pino fica FIXO no centro da TELA (`PinPicker.tsx` desenha), o mapa que
  se move. Arrastar o mapa chama `onUserPan` (nativo: `onRegionDidChange` + `isUserInteraction`,
  deprecated mas funcional; web: evento `dragend`, que só dispara em gesto do usuário — não precisa
  do truque de "isUserInteraction"). Setas de 50 m (`PinPicker`) continuam, mesmo destino
  (`setPoint`) — WCAG 2.5.7, não um substituto temporário.
- `apps/passenger/src/components/ride/RideRouteMap.tsx`+`.web.tsx` e o MESMO par em
  `apps/driver/src/components/map/` (cópia local, não compartilhada — ver "por que não
  packages/ui" abaixo) — mapa com `fitBounds`/`Camera bounds` para 2+ pontos, ou centro+zoom fixo
  para 1 ponto. Cada ponto é `{id, coordinate:{latitude,longitude}, color}`; nativo usa
  `PointAnnotation` com uma `View` colorida, web usa `new mapboxgl.Marker({color})` (NÃO
  `document.createElement` — ver armadilha abaixo).

**Por que NÃO entrou em `packages/ui`:** `@rnmapbox/maps`/`mapbox-gl` só estão instalados em
`apps/passenger`/`apps/driver` (`docs/mapbox.md`), nunca em `packages/ui`. Dava para seguir o
padrão de peerDependency (como `react-native-svg`/`lucide-react-native`), mas a arquitetura já
estabelecida (D-08 e o próprio `docs/mapbox.md`) trata o SDK de mapa como coisa POR APP — mantive a
duplicação pequena (2 arquivos × 2 apps) em vez de abrir uma frente nova de dependência compartilhada
sem pedido explícito.

**Armadilha: `apps/passenger`/`apps/driver` NÃO têm a lib `DOM` no `tsconfig`** (`lib: ["ES2022"]`,
sobrescreve o `["DOM","ESNext"]` do `expo/tsconfig.base` — canário deliberado contra código web
colado em arquivo nativo). `document.createElement(...)` quebra o typecheck (`TS2584: Cannot find
name 'document'`); `HTMLDivElement` como TIPO de `useRef` funciona mesmo assim (shim leve do
JSX intrinsic, não a lib inteira). Solução: `new mapboxgl.Marker({color})` em vez de montar um
`<div>` à mão — evita precisar de `document` para colorir o pino.

**Veículo (posição do motorista) é SEMPRE fabricado quando aparece — não existe
`DriverPositionPort` para o passageiro, nem GPS ligado no app do motorista ainda** (ver
[[project_c10_driver_mock_http]]). Por isso o marcador de veículo só entra na lista de pontos
quando `simulated` (passageiro) for `true` — em `http`, o marcador simplesmente não existe (mesmo
princípio do [[project_m05_dado_falso_e_d17_tempo_online]]: ausente, não inventado). Posição
calculada por interpolação linear reta entre origem/destino (`interpolate`, local a `corrida.tsx`
do passageiro) — decorativo, nunca uma rota real (que exigiria Directions, proibido guardar e fora
do escopo desta fatia).

**`RideMapLayout` (passageiro) ganhou `mapBackground?: ReactNode`** — quando presente, substitui
`MapPreviewBackground`+selo "mapa ilustrativo"+`mapContent` (as âncoras em % que simulavam pino/
carro sobre um fundo ESTÁTICO, agora sem sentido com mapa que pode ser arrastado/zoom). Os 9 estilos
de âncora (`mapStyles` antigo) foram removidos de `apps/passenger/app/(app)/corrida.tsx` inteiros —
nada reaproveitável sobrou. `RideVehicleMarker.tsx` e `SearchingPulse.tsx` (passageiro) ficaram
ÓRFÃOS (sem nenhum import) — não apaguei (fora do pedido), só registro aqui para quem decidir.

**Medido (Playwright web, `tools/qualidade-tela`, 390×844, token real do `.env` raiz):**
- PinPicker (`/destino?devLocal=ok&devPino=destino`): mapa real carrega (ruas de Natal visíveis,
  logo Mapbox), pino fixo no centro, arrastar o mapa ~480px muda o ponto E o endereço do balão
  (confirmado via `geoPort.reverse` mock: "Av. Eng. Roberto Freire, 2000" → "Local marcado no mapa"
  ao sair do raio de 150 m do mock — prova que o `point` real mudou, não só a tela).
- `/corrida?devPhase=searching_driver|driver_en_route|in_progress`: mapa real com pino verde
  (origem) + coral (destino) + azul (veículo, só quando simulado), `fitBounds` enquadra os 2-3
  pontos corretamente.
- Motorista `/corrida?devFase=in_progress` (M09): tinha ZERO mapa antes; agora mostra embarque
  (verde) + destino (coral) reais sobre ruas de Natal.
**Não verificado:** nativo (iOS/Android) — exige development build, mesma ressalva já registrada em
`docs/mapbox.md` para `mapbox-check`. `tsc` type-checa os arquivos `.tsx` nativos normalmente (sem
`moduleSuffixes` no projeto, a resolução de import por nome SEMPRE pega o `.tsx`, nunca o
`.web.tsx` — só o Metro em runtime escolhe por plataforma; typecheck de um lado não garante o outro
além da forma dos tipos baterem).

`npm run check:boundaries`, `typecheck` dos dois apps e as duas suítes de teste (10 + 5 casos) sem
regressão.

Relacionado: [[project_mapbox_attribution_p05_p06]] (o outro uso do Mapbox, sem mapa embutido),
[[project_c9_passageiro_mock_http]]/[[project_c10_driver_mock_http]] (por que não há posição real),
[[project_m05_dado_falso_e_d17_tempo_online]] (mesmo princípio de honestidade, tarefa irmã).

---
name: project_bloco3_m07_mapa_vt05_d17
description: Bloco 3 do motorista (03/12/2026) — mapa real na M07 (a caminho do embarque), RideRouteMap do driver upgradado com os 4 bugs já corrigidos no do passageiro, D-17 (Tempo online) confirmado já feito, e VT-05 (DriverMapPreview nunca vista) investigada e respondida.
metadata:
  type: project
---

**Pedido do Atlas:** 3 itens, só `apps/driver`. Antes de tocar em código, LI as fichas
(`docs/fichas-de-tela/M06-nova-corrida.md`, `M07-a-caminho-do-embarque.md`, `M08-embarque.md`,
`M09-corrida-em-andamento.md`) — e isso mudou o escopo real do item 1.

**1. Mapa real — o que a ficha já decidia, e o que eu mudei:**
- **M06 (oferta.tsx): decisão explícita "Sem mapa"** — "o único ponto que a oferta poderia mostrar
  é arredondado... um mapa com ponto impreciso convida o motorista a tirar conclusões erradas. O
  mapa entra na M07, com o endereço exato." `RideOffer.pickup`/`destination` são `ApproximatePlace`
  (ponto arredondado a ~1,1 km, `packages/domain/src/geo.ts`) — dava pra desenhar um mapa tecnicamente,
  mas a ficha já tinha decidido que NÃO devia. Não toquei em `oferta.tsx`.
- **M07 (en_route): a ficha SEMPRE previu mapa real** — "Até o C-12: `MapPreviewBackground
  variant='motorista'`" (placeholder, PROVISÓRIO até o SDK de mapa chegar). O C-12 é exatamente
  `@rnmapbox/maps`/`mapbox-gl`, que já existe desde a A6. Troquei `MapPreviewBackground` por
  `RideRouteMap` (1 ponto só, `MOCK_PICKUP_POINT`) dentro do mesmo `mapBlock`/`topCard` que a ficha
  já descrevia ("mapa em tela cheia com um cartão em cima"). Medido (ver abaixo): mapa real de
  Natal, pino verde no centro, cartão do topo (glassOnMap) sem colidir.
- **M08 (arrived): decisão explícita "sem mapa" (D-35)** — "o motorista está parado no ponto, o
  mapa não acrescenta nada." Não toquei.
- **M09 (in_progress): a ficha documenta "Sem mapa, como na prancha (D-35)... Se o Atlas quiser o
  mapa, ele entra como faixa de 168pt."** Só que o CÓDIGO já tinha `RideRouteMap` ali desde a A6
  original (`f535ec3`, mesmo dia) — decisão posterior do Atlas que SUPERA a ficha, registrada na
  memória `[[project_a6_mapa_real_corrida_e_destino]]` ("motorista só a corrida em andamento (M09)").
  **Discrepância real entre ficha e código, não resolvi** (não é meu papel reescrever decisão de
  produto) — só registro aqui para quem for atualizar a ficha. Não removi o mapa do M09 (já
  aprovado por decisão mais recente), só upgradei o componente por baixo (ver próximo item).

**RideRouteMap do motorista estava DESATUALIZADO em relação ao do passageiro** (cópia local
original da A6, antes dos 4 bugs serem achados e corrigidos NO PASSAGEIRO, mesmo dia). Reescrevi
`apps/driver/src/components/map/RideRouteMap.tsx`+`.web.tsx` espelhando EXATAMENTE o design atual
do passageiro (não copiei o arquivo — reconstruí a partir da leitura dos dois, ajustando só os
comentários para o contexto do motorista):
- API ganhou `routeLine`/`attributionCorner`/`fitPadding` (opcionais — M07/M09 do motorista não
  usam `routeLine` hoje, mas a API fica igual nos dois apps pros mesmos bugs não se repetirem numa
  2ª cópia divergente).
- Web: pontos viraram CAMADA `circle` (GeoJSON), não mais `mapboxgl.Marker` (o `Marker` estoura
  dentro do `addTo` em `_queryFogOpacity`, achado do passageiro no mesmo dia — a versão antiga do
  driver ainda usava `Marker` e teria o mesmo risco).
- Web: `map.resize()` antes de posicionar a câmera (canvas preso no tamanho de nascença).
- Web: UM listener persistente (`load`+`idle`, nunca `once` por render) lendo `latestRef` — a
  versão antiga do driver não tinha ESSE bug (só cria o mapa quando `points` já está pronto,
  síncrono), mas herdar o padrão evita o bug nascer se algum dia um ponto do driver chegar
  assíncrono (ex. GPS real).
- Nativo: `Camera` só aparece quando há `first` ou `hasLine` (nunca `points[0]!` non-null em array
  vazio).

**Medido (Playwright, Chromium real, script temporário em `tools/qualidade-tela/`, apagado depois):**
- M07 (`?devFase=en_route`, 390×844): 1 `canvas`, caixa do mapa 390×539 (preenche atrás do cartão
  do topo), 730 pixels próximos de `#22C55E` (pickup) no recorte — screenshot confirma visualmente
  ruas de Natal, pino verde centralizado, atribuição Mapbox no canto, zero sobreposição com o
  cartão "Embarque". Zero erros de console/página.
- M09 (`?devFase=in_progress`, 390×844): 1 `canvas`, caixa 350×200, 732 px perto de `#22C55E` +
  728 px perto de `#FF6B75` (destino) — os dois pinos aparecem, enquadrados (`fitBounds`),
  screenshot confirma Barro Vermelho (pickup) → Tirol (destino) sobre ruas reais. Zero erros.
- **Armadilha do script:** tentei trocar `?devFase=` por `pushState` (mesmo truque usado em telas
  com `?devEstado=`) para reaproveitar UMA sessão — não funciona aqui: `phase` em `corrida.tsx` é
  `useState(forcedPhase ?? 'en_route')`, só lido no MOUNT, sem efeito que reaja a mudança do
  parâmetro depois. `pushState` muda a URL mas a tela fica presa na fase antiga (texto nunca bate,
  timeout). Corrigido medindo M07 e M09 em CONTEXTOS separados (cada um com seu próprio bootstrap
  de sessão) — mais lento, mas correto. Registrar para quem escrever sondas permanentes: `?devFase=`
  de `corrida.tsx` só funciona com reload completo, ao contrário de `?devEstado=` em outras telas.

**2. D-17 ("Taxa de aceitação" → "Tempo online"): já estava feito** (sessão anterior do mesmo dia,
`[[project_m05_dado_falso_e_d17_tempo_online]]`) — conferi o código (`DailySummarySection.tsx`
mostra "Tempo online hoje") e, de brinde, o VT-05 abaixo confirmou AO VIVO: "0 min" aparece assim
que o motorista fica online (medindo de verdade, não só lendo o código).

**3. VT-05 — a DriverMapPreview, vista pela primeira vez:** só monta quando
`isOnline` (`{isOnline ? <DriverMapPreview /> : null}` em `index.tsx`) — e `isOnline` exige
`view.status === 'ready'` (cadastro aprovado) **e** o motorista ter tocado em "Ficar online". Por
isso "nunca foi vista": requer completar as 7 etapas de cadastro E ficar online, sem atalho de dev
documentado pra isso na Home (existe `?devCenario=aprovado`, que resolve só a 1ª parte). Cheguei lá
com `?devCenario=aprovado` + clique real no `testID="online-toggle-cta"` (Playwright).

**O que vi (medido, screenshot em anexo ao handoff do Atlas):** card de 180pt abaixo do toggle
"Online", fundo escuro ilustrativo, rota zigue-zague amarela (SVG), pino verde de embarque, anel
azul translúcido (posição do motorista) com um carrinho dentro, `MockBadge "mapa ilustrativo"` no
canto superior esquerdo, controles de localizar/zoom no canto superior direito — tudo dentro da
largura do card (sem vazamento), sem chip de cidade (honesto, D-17/mesmo princípio: sem
`locationPort` no app do motorista, o chip não aparece). Zero erros de console. **Nenhum bug
encontrado** — a prévia está correta e consistente com o resto do padrão (mesma peça 168-200pt da
ficha M05 §2). Não achei motivo pra mudar nada aqui.

Relacionado: [[project_a6_mapa_real_corrida_e_destino]], [[bug_rideroutemap_effect_vazio_e_resize_tardio]]
(os 4 bugs que portei pro driver), [[project_m05_dado_falso_e_d17_tempo_online]] (D-17 original).

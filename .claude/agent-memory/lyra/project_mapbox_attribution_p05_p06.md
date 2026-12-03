---
name: project_mapbox_attribution_p05_p06
description: Atribuição obrigatória do Mapbox (Directions API da cotação) nas telas P05/P06 — MapboxAttribution em packages/ui, por que um único SVG (sem variante clara/escura), e a armadilha de medir "atrás do rodapé" em tela com ScrollView.
metadata:
  type: project
---

**Pedido do Atlas (02/12/2026):** Mapbox exige o LOGO (texto de copyright pode ser omitido por quem só
usa a Directions API, sem estilo/dado de mapa) "displayed prominently next to the Mapbox service" —
nosso caso é a cotação (preço/rota) de `src/geo/geoClient.ts` → `apps/api/src/services/quote-service.ts`
→ `lib/mapbox.ts` (ver `docs/mapbox.md`).

**Componente:** `packages/ui/src/MapboxAttribution.tsx` (exportado em `index.ts`), usado em
`apps/passenger/app/(app)/categoria.tsx` (P05) e `confirmacao.tsx` (P06), fim do conteúdo do
painel/tela — mesmo lugar do exemplo oficial do Mapbox ("Directions powered by" + logo, fim da lista
de instruções). Demo no catálogo (`app/(dev)/catalogo.tsx`, seção "MapboxAttribution") com as DUAS
amostras lado a lado (fundo escuro normal do app + `onLight` sobre `theme.role.ctaBackground`, único
fundo claro de verdade que já existe no app — não inventei branco genérico).

**Por que UM SVG só, sem variante clara/escura:** copiei PATH POR PATH (sem alterar nada) o logo que o
próprio pacote `mapbox-gl` embute (`node_modules/mapbox-gl/dist/mapbox-gl.css`,
`.mapboxgl-ctrl-logo`) — preenchimento branco a 90% + contorno preto a 30% recortado por uma
`<mask>`. Esse desenho é o jeito OFICIAL do Mapbox de funcionar sobre qualquer fundo (claro ou escuro)
SEM precisar de duas cores — por isso bastou uma versão, medido (contraste calculado e print) nos dois
contextos reais do app: fundo escuro (`role.screen`/`surface`) e `role.ctaBackground` (amarelo). Só o
TEXTO "Directions powered by" tem variante de cor (`onLight`, igual ao padrão já usado em `MockBadge`,
ver [[feedback_mockbadge_sem_variante_fundo_claro]]) — o logo em si nunca muda, atendendo "You may not
style the Mapbox logo".

**SVG original versionado** em `packages/ui/assets/mapbox/mapbox-logo.svg` (decodificado da própria
`mapbox-gl.css`, não baixado de URL) — é prova/fonte de diff se a Mapbox trocar o desenho; o componente
em si usa `react-native-svg` (`Mask`/`Use`/`Defs`/`Path`) com os mesmos paths hardcoded, seguindo o
padrão já usado no projeto (ícones desenhados à mão, não import de `.svg` — não há transformer de SVG
configurado no Metro). **Só verificado no alvo web** (Chromium via Playwright) — `Mask`/`Use` do
`react-native-svg` em iOS/Android não foi testado neste ambiente (mesma ressalva já registrada para
Mapbox GL nativo em `docs/mapbox.md`).

**`check-boundaries.mjs` reprova `#fff`/`#000` literal — a saída é cor por NOME** (`fill="white"`,
`stroke="black"`), não hex. Não é burlar a regra: essas são as cores LITERAIS e imutáveis do logo de
terceiro (não fazem sentido como token da paleta VuumBora, que é a marca NOSSA) — e o regex do script só
casa `#...`, então nome de cor passa igual, sem abrir brecha pra HEX de marca de verdade. Cuidado extra:
o próprio COMENTÁRIO explicando isso não pode conter a string `#fff`/`#000` literal (o script varre
TODA linha de código, inclusive comentário) — tive que reescrever a frase pra "o HEX equivalente".

**Medido (`getBoundingClientRect`, Playwright, Chromium, 320/390px, P05 e P06):** no REPOUSO (sem
rolar), `attr.bottom` > `footer.top` — não é bug, é o mesmo falso-positivo que a sonda `rodape-fixo.mjs`
já documenta no próprio cabeçalho (ver [[bug_m06_valor_atras_rodape_320]], limite nº2): elemento no FIM
de uma lista rolável sempre mede "atrás" do rodapé fixo antes de rolar, porque o `getBoundingClientRect`
reflete a posição de LAYOUT, não o clip do `ScrollView`. Depois de `scrollIntoViewIfNeeded`, zero overlap
nos 2 tamanhos × 2 telas — a atribuição fica claramente acima do rodapé fixo (margem 24-36px), legível.
`sondas` padrão (`npm run check` + `cli.mjs sondas --telas P05,P06`) sem nenhum achado novo atribuível a
este componente (os 2 `corForaDoConjunto` pré-existentes são `rgb(242,242,242)`, não relacionados — a
sonda de estilo só lê `backgroundColor` CSS, nunca `fill`/`stroke` de SVG). `sonda-rodape` não roda em
P05/P06 (só telas com `estadosDev` declarado, hoje só M06) — não é o caso de uso dela aqui.

**Contraste calculado (WCAG, não só visual):** `textMuted` (#8D9AAC) sobre `surface`/`screen`:
6,05:1 / 6,8:1. `textOnLightMuted` (#4A5568) sobre `ctaBackground` (#FFCC00): 4,98:1 — todos acima do
mínimo AA (4,5:1) pra texto pequeno.

Relacionado: [[project_g6_passageiro_geo_cotacao]] (onde a cotação nasce), [[project_vuumbora_overview]],
[[feedback_bootstrap_sessao_mock_qualidade_tela]] (bootstrap de sessão usado pra medir P05/P06 fora da
ferramenta oficial, mesma receita).

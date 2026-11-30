---
name: project_f09_onda0_premium_componentes
description: F09 onda 0 (c)+(d) — tokens PP-7, dependências PP-8, ajustes de 6 componentes existentes e 9 componentes novos em packages/ui, depois com superfície de render nos catálogos (dev) dos dois apps. O que foi feito, o que foi medido de verdade e o que ficou pendente.
metadata:
  type: project
---

**ATUALIZAÇÃO (22/11/2026, 2ª rodada — catálogo):** o Atlas liberou editar `apps/*/app/(dev)/catalogo.tsx` (só essa
tela) pra dar superfície de render aos componentes que a 1ª rodada não conseguiu provar. Acrescentei seções no
catálogo do passageiro (já existia) e CRIEI o catálogo do motorista (`apps/driver/app/(dev)/catalogo.tsx` +
`apps/driver/src/components/catalog/{CatalogSection,CatalogRow}.tsx`, cópia das do passageiro). Isso resolveu quase
tudo que a seção "NÃO medido" abaixo listava — ver a atualização em cada item. Dois achados de bug REAIS nesta
rodada, não cosméticos:
1. **`ConfirmDialog` tinha foco quebrado desde o início** (não só "faltava armadilha") — o `react-native-web` já
   tem `ModalFocusTrap` embutido no `<Modal>`, e a minha própria armadilha (`useWebFocusTrap`) competia com ela. Pior:
   o scrim/Pressable decorativo (`focusable={false}`, prop que NÃO EXISTE no Pressable do RNW) quebrava o
   `focusFirstDescendant` do RNW de verdade. Ver [[bug_confirmdialog_pressable_decorativo_quebra_focusfirstdescendant]]
   — correção: `useWebFocusTrap` REMOVIDO (arquivo apagado), scrim virou `View` sem toque (decisão deliberada: diálogo
   de consequência não fecha "tocando fora"), botão Cancelar vem antes do de ação no JSX.
2. **`motion.duration.toast` virava `undefined`** depois de eu reiniciar o `expo start` sem `--clear` — Metro cacheia
   o JSON de tokens. Ver [[feedback_metro_cache_token_json_e_netinfo_chromium]].
3. **`NetworkBanner` offline não aparece no Chromium headless** sob `context.setOffline()` do Playwright —
   `navigator.connection` existe no Chromium (não no WebKit) e o NetInfo prefere escutá-lo; `setOffline()` não
   dispara `connection:change`. Confirmado que o COMPONENTE está certo testando no WebKit (apareceu, texto certo,
   sumiu ao voltar). Mesma memória acima.
4. **Reanimated/worklets: CONFIRMADO que funciona sem `babel.config.js`.** `babel-preset-expo@58.0.26`
   (`build/configs/expo.js:104-116`) detecta `react-native-worklets`/`react-native-reanimated` instalados e resolve
   o plugin sozinho. Provado com um worklet mínimo (`useSharedValue`+`useAnimatedStyle`+`withRepeat`) numa tela
   `(dev)` descartável: compilou, rodou, animou de verdade (opacity/scale mudando entre frames), zero erro — depois
   apagada. **Corrige o que a 1ª rodada tinha como pendência** ("reanimated inerte, precisa de babel.config.js" —
   não precisa). `PressableScale` continua em `Animated` do RN core (mais simples pro caso dele, não por limitação).
5. **Sonda de anel de foco (adaptada do `ring6.mjs` da Íris — o original sumiu do scratch antes de eu rodar,
   reimplementei o mesmo algoritmo num script próprio):** 100% dos alvos clicáveis do catálogo (passageiro: 12-13
   alvos; motorista: 16 alvos) passam com cobertura ≥60% nos 4 lados em Chromium E WebKit, incluindo TODOS os
   componentes novos e as variações (`ScreenHeader` com `onBack`, `ButtonCore size="prominent"`, rótulo de 2 linhas).
   Zero alvo sem anel.

**Ainda NÃO medido, honestamente:** `StarRating` continua fora dos dois catálogos (não acrescentei — não fazia parte
do pedido desta rodada). Prova em aparelho/emulador: zero, como sempre.

**Escopo (22/11/2026):** `docs/padrao-premium-telas.md` §15 + `docs/fichas-de-tela/README.md` (onda 0, c e d). Editei só
`packages/ui`, `packages/tokens`, o JSON de tokens e os `package.json`/`package-lock.json` dos apps — não toquei em
`apps/*/app` nem em `apps/*/src`.

**Tokens PP-7 (JSON `VuumBora_Claude_Design_System/tokens/vuumbora.tokens.json` + `packages/tokens/src/index.ts`):**
`color.map.*` (land/block/roadMinor/roadMajor/water/park vieram de `tools/art-assets/map.html`, já em uso no
placeholder; `label` é valor de julgamento meu, NÃO aprovado, flagar antes de produção), `color.map.balloon*`
(medido em `docs/direcao-de-arte.md:65`), `color.tint.yellowSoft`, `color.chart.*` (barActive/barInactive reaproveitam
HEX de `brand.yellow`/`border.default`; barMock/grid/label são julgamento meu), `gradient.promo` (sem consumidor
nesta fatia — o banner que o usaria saiu por PP-6/D-07), `motion.duration.*` e `motion.easing.*` (curvas
cubic-bezier padrão Material, não medidas na referência — julgamento meu), `layout.contentMaxWidth` (480) e
`layout.sheetHandleWidth/Height`. Helper novo: `easingCurves()` em `packages/tokens/src/index.ts` (mesmo padrão de
`gradients()`/`shadows()`).

**Dependências PP-8:** `react-native-reanimated@4.7.1` + `react-native-worklets@0.13.0` (peer dep dele),
`@react-native-community/netinfo@12.0.1`, `expo-haptics@~58.0.8` — versões exatas do bundle do Expo SDK 58
(`node_modules/expo/package.json` → `bundledNativeModules.json`). Instaladas nos dois apps + `npm install` na raiz
(lockfile atualizado). `netinfo` e `expo-haptics` já têm suporte a web embutido (não precisei de porta separada).
`reanimated` não está "wired" em nenhum componente ainda, mas **o mecanismo de build já foi confirmado funcionando
sem `babel.config.js`** (ver atualização no topo). `PressableScale` (C-13) usa `Animated` do próprio `react-native`,
não reanimated (mais simples pro caso dele) — ver
[[bug_webkit_foco_invisivel_em_pressable_anel_compartilhado]] para o padrão de anel de foco que ele NÃO inclui.

**Ajustes (c):** `ScreenHeader` (prop `align`, 'center' padrão — caixa da direita espelha a esquerda; seta
`ChevronLeft` do lucide; título/subtítulo `numberOfLines={2}`), `ButtonCore` (rótulo 2 linhas, `size="prominent"`
força altura de CTA em `secondary`/`danger`, resposta de toque via `PressableScale`), `PasswordInput` ("Mostrar"
virou `textSecondary`), `AppShell` (margem 16 abaixo de 375px via `screenPaddingCompact`, `contentMaxWidth` 480
centralizado), `BrandLogo` (lockup com `width:'100%'`+`maxWidth`+`aspectRatio`, não vaza mais o container),
`StarRating` (estrela lucide por padrão), `EmptyState`/`ErrorState` (ícone lucide — `Inbox`/`CircleAlert` — com prop
`icon` para trocar).

**Componentes novos (d):** `PressableScale` (C-13), `useNetworkStatus`+`NetworkBanner` (C-01), `ConfirmDialog` (C-03,
Modal do RN — ver atualização no topo sobre o foco, resolvido na 2ª rodada), `FooterActions` (C-04), `Toast` (C-05,
controlado, sem posição própria, duração = `theme.motion.duration.toast`), `SectionHeader` (C-07),
`ListRow`+`ToggleSwitch` (C-08, promovidos de
`apps/passenger/src/components/shared/*` — o app NÃO foi atualizado para usá-los), `MoneyText`+`EstimateLabel`+
`formatBRL` (C-10, `estimated:true` exige `label` em tempo de compilação), `SegmentedControl` (C-16, promovido de
`TripFilterChip`, ganhou o anel de foco que o original não tinha).

**NÃO construídos nesta fatia** (fora de onda 0 c/d, ou fora de `packages/ui`): `BottomSheet` (C-02), `PermissionPrompt`
(C-06), `VehicleIconBox` (C-11), adaptador de mapa (C-12), `OfferCountdown` (C-14, vive em `apps/driver`),
`DocumentStatusCard` (C-15, bloqueado por decisão 9).

**Medido de verdade (Chromium + WebKit, `expo start --web` em `apps/passenger`, catálogo em `(dev)/catalogo.tsx`,
LEITURA sem editar):** `AppShell` padding 16/20 e `maxWidth` 480 centralizado em 320/360/390/500/900/1280 (medição
por `getComputedStyle`, não só lido no código); `ButtonCore`: anel de foco por Tab sobrevive ao `PressableScale` em
Chromium E WebKit (screenshot), e o `transform:scale(0.97)` aplica de verdade durante o mouse down (child
`getComputedStyle().transform`); `PasswordInput` "Mostrar" em cinza (screenshot); `EmptyState`/`ErrorState` com os
ícones lucide renderizando (screenshot). `npm run check` e `npm test -w @vuumbora/ui` (119/119) verdes. `npm ci
--dry-run` verde. `expo export --platform web` e `--platform android` (perfil production, `EXPO_PUBLIC_API_URL`
https de teste) verdes nos dois apps, sem erro dos novos pacotes.

**NÃO medido (sem tela para renderizar — catálogo fica em `apps/*/app`, fora do meu limite de edição; não criei nem
editei tela nenhuma para provar isto):** `ScreenHeader` com `onBack` de verdade (ninguém no catálogo usa), `size=
"prominent"` e o rótulo de 2 linhas do `ButtonCore` (rótulos do catálogo são curtos demais pra quebrar), `StarRating`
(não está no catálogo), e TODOS os componentes novos (C-01, C-03, C-04, C-05, C-07, C-08, C-10, C-16) — nenhum tem
superfície de render ainda. Ver [[feedback_componente_sem_tela_de_prova]]. Zero prova em aparelho/Android físico
(Expo Go ou emulador).

Relacionado: [[feedback_componente_sem_tela_de_prova]], [[feedback_agente_concorrente_edicao_transiente]].

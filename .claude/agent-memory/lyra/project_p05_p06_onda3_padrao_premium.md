---
name: project_p05_p06_onda3_padrao_premium
description: Onda 3 do padrão premium no passageiro — P05 (categoria e orçamento, tela nova) e P06 (confirmação, reescrita): o que mudou, decisões tomadas e o que ficou de fora.
metadata:
  type: project
---

23/11/2026. Fichas: `docs/fichas-de-tela/P05-categoria-e-orcamento.md`, `P06-confirmacao.md`.
Base: `main` em `e9f6ddf` no início da tarefa — durante o trabalho o HEAD avançou para `65c39a4`
(dois commits de docs do Atlas/Apolo com fichas P07-P14/M06-M14 e decisões PP-10 a PP-15; não
tocam código, sem conflito com esta fatia).

**PP-2 finalmente aplicado de verdade:** a onda 2 (`[[project_p03_p04_onda2_padrao_premium]]`)
tinha preservado a categoria na Home "por pedido do Atlas" enquanto a P05 não existia. Agora ela
existe (`apps/passenger/app/(app)/categoria.tsx`, rota `/categoria`) e a Home (P03) perdeu de vez
a seção de categorias, o botão "Solicitar corrida" e o texto de ajuda — sobra só header, saudação,
busca de destino, atalhos e mapa. Fluxo: destino (P04) → categoria (P05) → confirmação (P06).

**P05 (novo):** mapa+painel (C-02 ainda não existe como componente de `packages/ui` — construí um
painel local com os tokens que JÁ existem para isso, `role.surface` + `elevation.3` +
`radius.xxl` + `layout.sheetHandle{Width,Height}`, sem a alça arrastável/gestos, que ficam para
quando o `BottomSheet` de verdade existir). `RouteMapBanner` (novo,
`apps/passenger/src/components/categoria/`) é o mapa ilustrativo com os dois balões
(`map.balloon`/`balloonBorderTop`/`balloonBorderBase`, já existentes desde a onda 2) + uma linha
decorativa de rota (`map.route`, sem coordenada real). `RideCategoryCard` e o helper de ícone por
categoria (agora `categoryVisuals.ts`) foram movidos de `components/home` para `components/categoria`
— pertencem à tela que de fato lista categorias agora.

**P06 (reescrita):** corrigidas as 6 lacunas que a própria ficha §11 listava: cartão chapado →
`SurfaceRaised`; dois selos na linha do título → UM selo (`MockBadge` "corrida de demonstração")
embaixo do cartão único (origem+destino+categoria+pagamento, com divisores); origem
amarela/destino laranja → `map.pickup` (verde)/`map.destination` (vermelho), ícone do carro
`textSecondary` (não mais `ctaBackground`); preço em `subtitle` → `heading` via
`MoneyText estimated` (C-10, junta rótulo+valor+tabular de graça); aviso de "falta escolher" em
texto solto → `InlineAlert tone="warning"`. Título mudou para "Confirme sua corrida" (copy da
ficha, G-27). **Achado só visto na captura, não lendo o código:** o CTA não estava em
`FooterActions` — a 320×568 ele ficava ABAIXO da dobra (G-11 reprovado), escondido pela lista de
pagamento acima dele. Corrigido movendo CTA+alerta+rodapé para `footer={<FooterActions>...}`.

**PP-3 (Apolo recomendava fundir P05+P06 num painel só com 2 estados) NÃO foi adotado** — o
prompt desta missão já descrevia o fluxo como 3 passos lineares (destino→P05→P06), interpretado
como a decisão do Atlas para esta fatia. Registrado no comentário do arquivo para quem revisitar.

**Seed de desenvolvimento novo:** `apps/passenger/src/dev/useDevRideSeed.ts` — mesmo padrão do
`?devAprovado=false` da M05 (`__DEV__`, query `?devSeed=1`). P05/P06, abertas DIRETO (sem passar
por Home/P04), não tinham destino na store — a ferramenta de captura (`cli.mjs capturar`)
navega direto pela rota via `auth-bootstrap.mjs`, nunca clicando o fluxo inteiro. Sem o seed, a
tela cairia sempre no estado `idle`/vazio. Também dei `paymentMethodId: 'pix'` como valor INICIAL
da store (não é só do dev seed): a ficha mostra "Pagamento: Pix" pré-selecionado por padrão, igual
à categoria (que já auto-seleciona a 1ª da cotação) — ninguém chega à P05/P06 sem nenhuma forma de
pagamento escolhida.

**Dois bugs de geometria achados só na captura** (não lendo o código): ver
[[bug_appshell_padded_false_bleed_margin_dobrado]] — margem negativa de sangramento sem padding
pra cancelar (`AppShell padded={false}`) estourava a viewport; e flex invertido (painel com
`flex:1` em vez do mapa) deixava um vão vazio enorme a 430×932.

**Achado que a sonda de foco NÃO confirmou sozinha:** o balão de origem (botão "Voltar e editar o
trajeto", `Pressable` novo sem `useKeyboardFocusRing`) foi corrigido com o mesmo hook/`focusRingStyle`
do resto do design system — mas a sonda automática de foco (screenshot-diff por lado) continuou
marcando `temIndicadorVisivel:false` mesmo depois da correção (lado "base" sempre 0% de cobertura,
possível limitação do algoritmo com elementos `position:absolute` sobrepostos no mapa). Medido
"na mão" com Playwright (`Tab` + `getComputedStyle(document.activeElement)`): o outline PINTA de
verdade (`solid, rgb(255,204,0), 2px`). Não recomendo confiar só na sonda de foco para elementos
absolutos sobre o mapa — conferir por `getComputedStyle` quando a sonda disser "sem indicador" e o
código já usar o hook certo.

**Achado de processo:** durante a tarefa, um commit do Atlas (`71b6dd1`, "docs: fichas de tela das
ondas 3 a 5...") varreu e registrou como rename o meu `git mv` AINDA NÃO COMMITADO de
`RideCategoryCard.tsx` (`home/` → `categoria/`) — reforça
[[feedback_agente_concorrente_edicao_transiente]]: outro agente rodando `git add -A` no meio do
meu trabalho capturou uma mudança minha de working tree dentro de um commit "docs:" que não devia
tocar código de app. Sem dano funcional (é rename puro, zero conteúdo mudado), só hygiene.

**Como medi:** `node tools/qualidade-tela/cli.mjs capturar/sondas/lado-a-lado --telas P05,P06` com
`expo start --web` ao vivo, `?devSeed=1`. Zero `ultrapassaViewport`, zero `sobreposicoes`, zero
`textoTruncado` (depois do fix de `numberOfLines` do balão), zero `contrasteReprovado`, CTA
visível sem rolar em 320×568 nas duas telas. `npm run typecheck --workspace=apps/passenger` e
`node scripts/check-boundaries.mjs` limpos. NÃO testado: WebKit, TalkBack/VoiceOver, fonte 200%,
Android físico (G-14/G-16/G-23/G-24, fora do alcance desta ferramenta).

**Zona tocada:** `apps/passenger/app/(app)/{index,destino,categoria,confirmacao}.tsx`,
`apps/passenger/src/{components/categoria/*,dev/useDevRideSeed.ts,store/useRideRequestStore.ts}`,
`tools/qualidade-tela/screens.config.mjs` (entradas P05/P06). **Não toquei** `packages/ui`,
`apps/driver`, `apps/admin`.

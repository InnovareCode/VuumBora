---
name: bug_appshell_padded_false_bleed_margin_dobrado
description: Copiar a técnica de "sangramento" (margin horizontal negativa) do HomeMapPreview para uma tela com AppShell padded={false} estoura a viewport — a margem negativa cancela um padding que não existe.
metadata:
  type: feedback
---

23/11/2026, construindo `RouteMapBanner` (P05/P06, onda 3). `HomeMapPreview` (P03) sangra até a
borda com `marginHorizontal: -bleedMargin` — e isso funciona lá porque o `AppShell` da Home é
`padded={true}` (o padrão): a margem negativa CANCELA o padding do `AppShell`, resultando na
largura exata da viewport.

**O bug:** copiei a mesma fórmula (`bleedMargin` por breakpoint, `marginHorizontal: -bleedMargin`)
para uma tela nova com `AppShell padded={false}` (correto pela ficha: "tem mapa, sem glow nem
padding — o mapa sangra por natureza"). Sem padding nenhum para cancelar, a margem negativa só
ALARGAVA o elemento para além da viewport (2× `bleedMargin`, um de cada lado) — o sintoma visível
foi o `MockBadge` "mapa ilustrativo" (ancorado em `right: spacing[2]` do próprio elemento) cortado
na borda direita da tela, IDÊNTICO nas quatro larguras (320/360/390/430), o que devia ter sido a
pista: um bug de margem fixa por breakpoint não erraria pelo MESMO tanto em todas as larguras.

**Correção:** removida a lógica de `bleedMargin`/margem negativa inteira — com `AppShell
padded={false}`, o elemento já nasce na largura certa (um `View` comum estica para o pai via
`flex`/`alignItems: stretch` por padrão no RN). Quem precisa do respiro lateral nesse caso é o
CONTEÚDO que fica DENTRO do elemento sem padding (aqui, o painel inferior) — ele aplica o próprio
`paddingHorizontal` responsivo (`width < 375 ? screenPaddingCompact : screenPadding`), não o
`AppShell` nem o mapa.

**Lição:** margem negativa de sangramento só faz sentido onde HÁ um padding de pai para cancelar.
Antes de copiar a fórmula de outro componente, perguntar "este `AppShell` é `padded`?" — se não
for, a margem negativa é sempre sobra, nunca cancelamento. Ver também
[[bug_glow_decorativo_sem_overflow_hidden]] (outro caso de elemento vazando por conta de um
cálculo de posicionamento que não considerou o ancestral real).

**Bug irmão, mesma tela: quem cresce para ocupar a sobra vertical.** A ficha P05 diz "430×932: o
mapa GANHA A SOBRA; o painel tem a altura do conteúdo" — mas o primeiro rascunho tinha
`flex:1` no PAINEL (dentro do `ScrollView` com `flexGrow:1` do `AppShell`) e altura FIXA no mapa.
Resultado: a 430×932 sobrava um vão vazio enorme entre o fim do conteúdo do painel e o CTA fixo no
rodapé (G-13, "buraco de fundo"). Corrigido invertendo: `RouteMapBanner` ganhou `flex:1` +
`minHeight` (por breakpoint, nunca um valor fixo só — mesma técnica do `bleed` do
`HomeMapPreview`), e o painel ficou SEM `flex` (altura natural do conteúdo). Regra: quando a ficha
diz explicitamente qual elemento "ganha a sobra", é ESSE que leva o `flex:1` — o padrão
"container com `flexGrow` empurra o filho de baixo" não é universal, depende da ficha.

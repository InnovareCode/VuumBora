---
name: bug_routeinputcard_outline_e_texto_fixo
description: Dois achados reais ao construir o RouteInputCard da P04 — anel nativo do navegador num <input> cru, e a MESMA causa raiz de bug_flex_fixo_espreme_texto_flex1_vizinho reaparecendo em componente novo.
metadata:
  type: feedback
---

22/11/2026, construindo `RouteInputCard` (P04, origem/destino) sem passar pelo `InputCore`
(porque a ficha pedia um arranjo visual — um cartão só — que o campo genérico não cobre).

**Achado 1 — anel branco do navegador num `<input>` cru.** Usei `RNTextInput` direto (não
`InputCore`), e esqueci o que o próprio `InputCore` já resolve: no web, todo `<input>` focado
ganha o anel padrão do Chromium/WebKit por cima do texto, a MENOS que `outlineStyle:'none'`
seja passado na prop `style` quando `Platform.OS === 'web'`. Só vi o defeito numa CAPTURA (não
lendo o código) — print mostrou um retângulo branco colado no texto "midway", em vez do destaque
do design system. **Regra geral, não só do InputCore:** qualquer `RNTextInput` cru no web
precisa do `WEB_NO_INNER_OUTLINE` — se for criar outro campo fora de `packages/ui`, replicar.

**Achado 2 — [[bug_flex_fixo_espreme_texto_flex1_vizinho]] de novo, em código MEU, no mesmo
dia que eu já tinha essa memória.** O campo "bloqueado" (`editable=false`, mostra "Sua
localização atual") tinha um texto fixo "Tocar para alterar" como irmão de largura fixa
(`flexShrink:0`) ao lado do rótulo `flex:1` — a 360pt, "Sua localização atual" cortava para
"Sua localização at…". Ter a memória não bastou: eu só vi o truncamento numa captura a 360px,
não ao escrever o componente. **Correção:** tirei o texto fixo, pus um `ChevronRight` (ícone,
não encolhe por natureza, e é o padrão do `ListRow` para "isto é clicável"). A
`accessibilityLabel` já carregava "Tocar para alterar" para leitor de tela — nada se perdeu.

**Lição prática:** memória de bug não substitui medir. Toda vez que um elemento de largura FIXA
fica ao lado de um texto `flex:1`, testar explicitamente a largura mais estreita da matriz
(320/360) ANTES de dar o componente como pronto — não confiar em "já sei desse bug, não vou
cometer de novo".

---
name: bug_sonda_contraste_ignora_alpha_fundo_translucido
description: A sonda de contraste de tools/qualidade-tela trata um backgroundColor translúcido (rgba com alpha<1) como se fosse sólido na própria cor nominal, ignorando o alpha — dá falso positivo no glifo "i" do InlineAlert (medido 1,92:1; real é 7,0:1). Não é bug do token role.info.
metadata:
  type: project
---

**O achado (22/11/2026):** o portão da onda 0/1 reprovou o glifo "i" do `InlineAlert`
(`tone="info"`) com razão **1,92:1** contra o limiar de 4,5:1 (G-20), atribuído ao token
`role.info` (`color.semantic.info` em `packages/tokens`). Medi a renderização REAL (pixel
de verdade, não CSS computado) com um script Playwright ad-hoc que navega até o
`RegistrationNotice` do M02 (sempre visível, sem estado), tira screenshot em
`deviceScaleFactor:2` e lê o PNG com `pngjs` no pixel mais distinto do glifo e num pixel
de fundo ao lado, dentro do mesmo aviso. Resultado: o pixel de tinta do "i" É a cor
nominal do token, `rgb(110,168,255)`; o fundo real composto ao redor é `rgb(19,29,45)`
(bem mais escuro que `role.borderControl` puro); **contraste real: 7,02:1** — passa com
folga o limiar de texto normal (4,5:1).

**Causa raiz do 1,92:1 (confirmada, não é o token):** `tools/qualidade-tela/lib/probes/contraste.mjs`,
função `fundoEfetivo()`, sobe a árvore de ancestrais procurando o primeiro `backgroundColor`
com `a > 0` e devolve o `{r,g,b}` **nominal** dele como "fundo sólido" — sem multiplicar pelo
alpha nem compor com o que está atrás. O `root` do `InlineAlert` declara
`backgroundColor: withAlpha(role.borderControl, 0.1)` (`rgba(102,118,142,0.1)`, ver
`packages/ui/src/colorAlpha.ts` e `InlineAlert.tsx:65`). Como `a=0.1>0`, a sonda aceita essa
camada como "sólida" e calcula contraste do glifo contra `rgb(102,118,142)` NU — o mesmo tom
médio-claro que, a 10% de opacidade sobre o fundo escuro real (`theme.role.screen`/`surface`,
#070D18/#111B2A), vira quase preto. `contraste(info, borderControl_nu) = 1,915` bate com o
"1,92" relatado; `contraste(info, fundo_real_composto) ≈ 6,5–8,1` dependendo do ancestral
sólido mais próximo (screen, surface ou elevated).

**Por que isto NÃO bloqueou a onda 1 nem exigiu mexer no token:** o pedido original (Atlas)
pedia "ajuste a cor do glifo (ou o token) para 4,5:1 ou mais" partindo da premissa de que o
1,92:1 era real. Medindo antes de agir (skill `medir-antes-de-afirmar`), a premissa caiu —
mudar `role.info` teria sido corrigir algo que não está quebrado, arriscando efeitos
colaterais em outros consumidores do mesmo token (`StatusBadge` variante `info`,
`color.map.userLocation` é valor separado mas mesmo HEX). Reportei o achado em vez de tocar
no token.

**Para quem for corrigir a sonda** (fora da minha fronteira nesta tarefa — é
`tools/qualidade-tela`, ferramenta da Íris): `fundoEfetivo()` precisa compor alpha, não só
checar `a>0`. Esboço: ao achar uma camada com `0<a<1`, continuar subindo para achar o PRÓXIMO
fundo (sólido ou outra translúcida) e compor `cor_final = cor_translucida*a + fundo_de_baixo*(1-a)`,
recursivamente, até achar um `a===1` real ou esgotar a árvore. Sem isso, qualquer elemento que
use o padrão "tingido" do design system (`withAlpha(cor, 0.1-0.14)`, usado em `StatusBadge`,
`InlineAlert`, variantes tingidas em geral — ver [[feedback_ds_itens_compartilhados_packages_ui]])
vai reprovar contraste por esta mesma causa, não por cor real ruim.

**Como medir isto de novo rapidinho:** subir `iniciarServidorDev` do app, navegar até uma tela
com o elemento, `page.screenshot` com `deviceScaleFactor:2`, ler o PNG com `pngjs`
(`PNG.sync.read`), amostrar o pixel mais distinto dentro do bounding rect do nó de texto
(`getBoundingClientRect` via `page.evaluate`) e comparar com um pixel de fundo a alguns px de
distância dentro do MESMO elemento pai. Rodar fora do repo (scratchpad) falha o `import`
de `pngjs` porque a resolução ESM de specifier nu sobe a árvore a partir do arquivo, não do
cwd — coloquei o script temporário dentro de `tools/qualidade-tela/.saida/` (já
`.gitignore`d) e apaguei depois de rodar.

Relacionado: [[project_m01_m02_onda1_motorista_entrada]], [[project_passageiro_onda1_entrada_p01_p02]],
[[feedback_qualidade_tela_saida_compartilhada_entre_agentes]].

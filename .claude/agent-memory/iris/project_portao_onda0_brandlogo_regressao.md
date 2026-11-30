---
name: project-portao-onda0-brandlogo-regressao
description: Portão da onda 0 (F09) — REPROVADO em 9ddb194 (BrandLogo lockup quebrado), APROVADO após a03961e (dois bugs corrigidos, um da onda 0 e um pré-existente)
metadata:
  type: project
---

**Atualização (reabertura, mesmo dia):** o portão foi REABERTO sobre `a03961e` (dois commits de correção em cima
do `9ddb194` abaixo) e o veredito final é **APROVADO**. Veredito completo com a seção "Reabertura a03961e":
`docs/veredito-iris-portao-onda0.md`.

**Correção de premissa importante:** o corte do CTA em P02a (login) **não era só** o `BrandLogo` — tinha um
segundo bug, pré-existente em `main` (a seta de voltar do `AuthHeader` ocupando altura de fluxo), achado pela Lyra
e confirmado por mim de forma independente (clonei `main` puro 0e61776, medi de novo: CTA cortado em y=603 ANTES
de qualquer fatia tocar o código). M01 (entrar, motorista) não tem seta de voltar — para ele, o `BrandLogo` sozinho
já bastava para cortar o CTA, e já era mesmo regressão pura da onda 0 (confirmado: `M01` bate pixel a pixel com a
linha de base depois do fix, sem precisar do segundo commit). **Lição:** quando dois bugs se empilham no mesmo
sintoma (CTA cortado), separar qual pertence à fatia em auditoria e qual é antigo exige medir CADA UM
isoladamente, não só "achei a causa e já reprovei" — o `BrandLogo` era real e bastava para reprovar, mas não era a
história inteira.

Relato original (passada que reprovou, mantido abaixo para contexto):

Candidata: `main` + `fatia/f02` (já integrada depois, `b9b4cfa`) + `fatia/f09-onda0` (`9ddb194`).

**Achado que reprova:** `packages/ui/src/BrandLogo.tsx`, variante `lockup`. A onda 0 trocou o cálculo de altura
explícito (`height: Math.round(width/aspect)`) por `{ width:'100%', maxWidth, aspectRatio }`. O `aspect-ratio` do
CSS não é respeitado pelo `Image` do React Native Web nesta composição (sem `height` explícito): a altura
renderizada trava em 183px (a altura nativa do PNG a 1x) **independente da largura pedida** — logo vira alto
demais em `sm` (160×183 em vez de 160×122, usado no `AuthHeader` de login/cadastro/entrar/criar-conta) e achatado
em `lg` (320×183 em vez de 320×244, usado em `boas-vindas`). Prova: medi `getBoundingClientRect` nos dois lados
(código puro em `main`, via `expo start --web` ao vivo, bate com a fórmula antiga; candidata bate com os números
quebrados), e confirmei que só `fatia/f09-onda0` toca esse arquivo (`git diff` contra a base `f2a4472`, antes do
F02).

**Impacto real, não só estético:** em 320×568, o CTA "Entrar" fica **fora da tela sem rolar** em P02a (login,
passageiro) e **cortado no rodapé** em M01 (entrar, motorista) — G-11 quebrado nos dois, confirmado comparando
contra a MESMA rota/tamanho antes da onda 0 (cabia inteiro). Nenhuma das 5 telas tocadas (P01, P02a, P02b, M01,
M02) passou de nota 6.

**Lição para a próxima vez que alguém mexer em `BrandLogo` ou em qualquer `Image` com `aspectRatio` sem `height`
explícito no RN Web:** medir a altura renderizada de verdade com Playwright antes de dar por pronto — o preview
no editor/Figma não mostra esse tipo de quebra, e o bug é 100% silencioso (não gera erro, só estica/achata a
imagem).

Ver também [[feedback-ferramenta-qualidade-tela-export-quebrado]] (workaround de captura usado).

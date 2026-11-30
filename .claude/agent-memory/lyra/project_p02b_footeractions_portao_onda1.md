---
name: project_p02b_footeractions_portao_onda1
description: Fechamento dos 2 restos do portão da onda 1 (docs/veredito-iris-portao-onda1.md) — P02b ganhou FooterActions (G-11) igual ao M02; o contraste do "i" acabou sendo falso positivo da sonda, não do token (22/11/2026).
metadata:
  type: project
---

Escopo: `apps/passenger/app/(auth)/cadastro.tsx`, zona `apps/passenger/app/(auth)`. Base
`main` em `394a0d6` (depois do merge das duas ondas 1).

**1) G-11 do P02b — CTA sem rolar.** O cadastro do passageiro tinha o CTA + alerta de erro +
resumo "Revise os campos" + rodapé "Já tem uma conta?" soltos no fim do `ScrollView`
(`styles.actions` depois do `LegalConsentFields`) — em 320×568 só aparecia rolando o
formulário de 5 campos inteiro. Copiei o padrão já usado pelo M02 do motorista
([[project_m01_m02_onda1_motorista_entrada]]): tudo isso foi para dentro de um
`FooterActions` (C-04) passado como `footer` do `AppShell`, igual estrutura, testID
`cadastro-footer`. Nada de lógica mudou (mesmo `onSubmit`, `handleAction`, `showSummary`),
só a localização do JSX.

**Medido, não deduzido:** `node tools/qualidade-tela/cli.mjs sondas --telas P02b` (portas
`QUALIDADE_TELA_PORTA_PASSAGEIRO=9201`, acima de 9000 como pedido) deu `ultrapassaViewport:0`,
`sobreposicoes:0`, `contrasteReprovado:0` nas 8 combinações (4 larguras × 2 estados).
`ctaInicial.visivelSemRolar: true` nas 3 larguras pedidas (320, 360, 390) — confirmei também
visualmente abrindo os 3 PNGs de `node tools/qualidade-tela/cli.mjs capturar --telas P02b`:
o botão "Criar conta" fica fixo no rodapé, sempre visível. `npm run typecheck -w
apps/passenger` e `node scripts/check-boundaries.mjs` limpos.

**2) Contraste do "i" — acabou NÃO sendo o token.** Ver
[[bug_sonda_contraste_ignora_alpha_fundo_translucido]] para o achado completo: o 1,92:1
reportado pelo veredito da onda 1 é um falso positivo da PRÓPRIA sonda (`contraste.mjs`
trata o `backgroundColor` translúcido do `InlineAlert` como sólido, ignorando o alpha). Medi
o pixel renderizado de verdade (Playwright + `pngjs`, sem editar nada) e o contraste real é
7,02:1 — passa o limiar de 4,5:1 com folga. **Não toquei no token `role.info` nem no
`InlineAlert.tsx`** porque não havia nada para corrigir ali; mudar o token teria sido
"consertar" uma cor que já está certa, arriscando `StatusBadge` e outros consumidores à toa.

**Não verificado:** fonte 200%, teclado aberto/aparelho real, WebKit (fora do alcance da
ferramenta, mesma lacuna de sempre). Não rodei `lado-a-lado` (G-07b) desta vez — o escopo era
fechar os 2 achados específicos do portão, não reauditar a tela inteira contra a prancha.

Relacionado: [[project_passageiro_onda1_entrada_p01_p02]], [[project_m01_m02_onda1_motorista_entrada]].

---
name: project_m01_m02_onda1_motorista_entrada
description: Onda 1 (entrada) do padrão premium no app do motorista — M01 (entrar) e M02 (criar conta). O que mudou, o que foi medido de verdade, e a pendência de token que não é minha para resolver (contraste do "i" do RegistrationNotice).
metadata:
  type: project
---

**Escopo (22/11/2026):** `docs/fichas-de-tela/M01-entrar.md` e `M02-criar-conta.md`, zona
`apps/driver/app/(auth)` + `apps/driver/src/components/auth` (sem tocar `packages/ui`, `apps/passenger` nem
`apps/admin`). Partia de `main` em `b8b41bb` (onda 0 do padrão premium já mergeada).

**O que mudou:**
- `AuthHeader` (`apps/driver/src/components/auth/AuthHeader.tsx`) ganhou 2 props novas: `logoVariant`
  ('lockup' | 'selo', padrão 'lockup') e `titleAlign` ('center' | 'left', padrão 'center'). Também ficou responsivo:
  lockup usa `size="sm"` com altura de viewport < 640pt e `size="md"` acima disso (`useWindowDimensions`, mesmo corte
  que `boas-vindas.tsx` do passageiro já usa) — antes era sempre `sm` fixo, nunca aproveitava o tamanho que a ficha
  pede ("lockup md 240") em tela alta.
- **M01 (`entrar.tsx`):** título do `AuthHeader` corrigido para "Acesse sua conta" (copy da ficha; antes era
  "Entrar" — duplicava o rótulo do CTA e divergia da ficha), alinhado à esquerda (`titleAlign="left"`), sem
  subtítulo (a ficha não tem um nesta tela). O link "Esqueci minha senha" foi movido de dentro do formulário
  (`align="flex-end"`, entre os campos) para depois do CTA, centralizado — posição exata da ficha. `AppShell` ganhou
  `glow` (faltava, lacuna 1 da ficha).
- **M02 (`criar-conta.tsx`):** título "Criar conta" → "Criar sua conta" (copy da ficha). `AuthHeader` passou a usar
  `logoVariant="selo"` em vez do `lockup` — **este é o item do portão da onda 0 que ficou pendente** ("ficha pede
  selo, código usa lockup", `docs/veredito-iris-portao-onda0.md`). `AppShell` ganhou `glow`. CTA + alerta de erro +
  resumo de campos + rodapé "Já tem uma conta? Entrar" foram movidos para dentro de `FooterActions` (C-04), passado
  como `footer` do `AppShell` — **primeiro consumo real deste componente** (construído na onda 0, nunca usado em
  tela nenhuma até agora). Resolve o G-11 que estava quebrado: antes o CTA só aparecia depois de rolar o formulário
  inteiro em 320×568 (`visivelSemRolar:false`, y=1150); agora fica sempre visível, fixo no rodapé
  (`visivelSemRolar:true` nos 4 tamanhos).

**Medido de verdade (não só typecheck):** `npm run typecheck -w apps/driver` e `npm run check:boundaries` limpos.
`tools/qualidade-tela` (Metro vivo, Chromium, 4 larguras × 2 estados × 2 telas = 16 capturas): zero
`ultrapassaViewport`, zero `sobreposicoes`, zero `textoTruncado`, zero `alvosPequenos` nas duas telas, nos 4
tamanhos. G-07b (lado a lado com a prancha) conferido visualmente nas duas telas — ordem dos blocos, posição do CTA,
ícones e contagem de amarelo batem, com as únicas divergências sendo as já documentadas (D-01 Google oculto, D-03
"Lembrar" fora, D-04 sem "confirmar senha", e o `RegistrationNotice` que a ficha already manda manter). Ver
[[bug_qualidade_tela_saida_compartilhada_entre_agentes]] para a armadilha que quase me fez reportar um falso
positivo no G-07b (composto corrompido por escrita concorrente de outra sessão no `.saida` compartilhado) — resolvido
regenerando capturar+lado-a-lado em sequência imediata e conferindo o PNG cru.

**NÃO medido:** fonte 200%, teclado aberto, TalkBack/safe area em aparelho (fora do alcance da ferramenta, igual a
toda fatia anterior). Foco de teclado só rodou em Chromium (limitação conhecida da ferramenta, WebKit fica de fora
da matriz principal).

**Pendência que NÃO é minha para resolver — relatando como a tarefa pediu:** o ícone "i" do `RegistrationNotice`
(tom `info` do `InlineAlert`, `packages/ui/src/InlineAlert.tsx:48`) tem contraste de 1,92:1 contra o fundo do aviso
— abaixo do mínimo de 4,5:1 (G-20). A causa é o TOKEN `role.info` (`color.semantic.info` em
`packages/tokens/src/index.ts:190`), não o componente que o consome (`RegistrationNotice.tsx` só passa `tone="info"`,
não tem como sobrescrever a cor do glifo). Ajustar isso exige mexer em `packages/ui`/`packages/tokens`, fora da
minha zona nesta fatia — fica para quem acompanha a onda de tokens/design system (mesmo achado já estava registrado
no portão da onda 0, pré-existente, não é novo).

**Confirmado como pré-existente, não regressão minha:** contagem de "sem indicador de foco" (3 em M01: 2 inputs +
1 botão; 4-7 em M02 dependendo do tamanho, variação por conta de quais elementos ficam dentro do viewport medido) —
são os mesmos `TextInput`/`PasswordInput`/`PrimaryButton`/`LinkButton` de `packages/ui`, sem anel de foco visível
quando embutidos nestas telas (apesar do catálogo isolado do F09 onda 0 ter medido 100% de cobertura — a diferença
deve estar em como o Tab/`:focus-visible` se comporta dentro de um formulário real vs. o catálogo; não investiguei a
fundo, fora do escopo desta fatia). `possivelLegado` (3, em M02) e `corForaDoConjunto` (2) são as caixas do
`LegalConsentFields` (checkbox nativo, fundo `rgb(242,242,242)`), já registrado no portão da onda 0 como pendência de
quem mexer nesse componente — não toquei nele.

Relacionado: [[project_f09_onda0_premium_componentes]], [[bug_authheader_back_button_empurra_logo_320x568]],
[[bug_qualidade_tela_saida_compartilhada_entre_agentes]].

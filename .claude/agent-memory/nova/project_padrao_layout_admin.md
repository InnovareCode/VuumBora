---
name: project-padrao-layout-admin
description: Padrão único de layout do admin (03/12/2026) — larguras focus/form/detail/list, alinhamento à esquerda, tokens layoutDesktop no JSON, componentes Page/PageSection/StandaloneFrame
metadata:
  type: project
---
Spec em docs/padrao-layout-admin.md (03/12/2026), nada implementado ainda.
- Larguras (múltiplas de 64): focus 448, form 768, detail 1152 (= 768 + 24 + lateral 360), list 1280.
- Dentro da casca o container é alinhado à ESQUERDA (só focus centraliza), para o h1 ficar no mesmo x em toda tela.
- Tokens novos vão num grupo NOVO `layoutDesktop` do vuumbora.tokens.json (v1.4.0), não no `layout`: packages/tokens lê `raw.layout` inteiro e os apps RN herdariam medidas de desktop. Padding/ritmo não viram token: são aliases `--admin-*` sobre `--space-*` no global.css; larguras viram `--container-*` no @theme (max-w-focus etc.).
- Armadilha: o @theme do admin sobrescreve --spacing-0..10, então `p-8` = 40 px, não 32.
- "13 telas" = 11 páginas + SessionUnavailable + "Verificando sessão".

**Why:** dono quer o admin como patamar premium; o defeito principal era borda/título pulando entre telas e cada tela com seu quadro.
**How to apply:** tela nova do admin usa `Page width=` (obrigatório) ou `StandaloneFrame`; sem mb-* em filho direto de Page; sem CSS Module em página. Pendências P1 (alinhamento de E-mail/Segurança) e P2 (cartão do login 448) são do dono.

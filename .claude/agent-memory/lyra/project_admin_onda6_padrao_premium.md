---
name: project_admin_onda6_padrao_premium
description: Onda 6 do padrão premium no painel admin (A01-A08), 27/11/2026 — o que mudou de decisão (FilterTabs, cartões de usuário, h1 único), como foi medido (vite dev mock + vite dev http com API falsa no page.route, 3 motores) e o que ficou pendente.
metadata:
  type: project
---

Entregue sem commit (o Atlas commita). Zona: só `apps/admin/**`.

**Decisões que não se deduzem do código:**
- Abas de filtro = `components/FilterTabs.tsx`: papel `tab` + `aria-selected` (o `aria-pressed` saiu — é de
  `role=button`), ativação MANUAL (seta só move o foco; trocar filtro chama a API), uma aba no Tab, `tabpanel`
  com `aria-labelledby`. Usado em A02, A08 e, desde 27/11 (liberado pelo Atlas depois do commit da onda 6), na fila de documentos (D7),
  com o aviso de vencido, os estados e a tabela dentro do `tabpanel`.
- A02 sem coluna "Perfil": os chips moram sob o nome; abaixo de 640 px cidade e data descem para a linha de
  apoio. A08: tabela de 768 px para cima ("Usuário" = nome+e-mail, "Papel e status" juntos, "Criado em" só ≥1280),
  cartões abaixo. Botões das linhas com `aria-label` "Trocar papel de {nome}" / "Desativar {nome}".
- Um `<h1>` por tela: o rótulo da área no topo do `AppShell` virou `<p>` (era `<h2>` antes do `<h1>`); o título do
  herói do `AuthSplitLayout` virou `<p>` (dava dois `<h1>` a ≥1024); `RecoveryCodesPanel` ganhou `headingLevel`
  (h1 no login, h2 no diálogo); A03 sem dados tem `<h1 class="sr-only">`.
- A07 saiu da rota fixa `/driver-applications` para `/` (o revisor caía no "sem acesso").
- Escala de espaçamento não linear: [[bug_admin_escala_spacing_nao_linear]]. Estouro dos usuários:
  [[bug_sronly_em_tabela_com_rolagem_vaza_pagina]].

**Como foi medido (reaproveitar):** dois `vite dev` — `VITE_API_MODE=mock` (:4321) e
`VITE_API_MODE=http VITE_API_BASE_URL=http://fake-api.test` (:4322; variável de shell vence o `.env.local`) —
com a API falsa no `page.route` (OPTIONS respondido à mão, CORS de origem exata). O http cobre o que o mock não
simula: 2FA do login (código, ativação + QR, códigos), A04/A05 com dados, carregando (resposta segurada),
vazio e erro (500), sessão indisponível. Sondas: estouro do documento + por elemento, alvos ≥44 (checkbox pelo
`<label>`), fonte ≥16 nos campos, contraste com alpha composto (cor pintada em canvas 1x1 → sRGB real, cobre
oklab/color-mix), foco por Tab real comparando estilo focado x desfocado, `<h1>` único. 962 checagens no
Chromium; 186 em WebKit e Firefox via `executablePath` para os builds em cache (`webkit-2370`,
`firefox-1538`) com o playwright-core 1.63. WebKit não põe link no Tab (comportamento do Safari, não bug).
Linha de base: as mesmas sondas rodadas ANTES das mudanças reprovaram (é o controle negativo).

**Pendente / não provado:** API real (tudo foi mock ou API falsa); capturas de A02/A03/A06/A07/A08
na galeria são do mock (faixa de demonstração aparece de propósito), A01/A04/A05 são do http.

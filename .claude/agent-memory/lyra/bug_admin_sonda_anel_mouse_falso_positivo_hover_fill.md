---
name: bug_admin_sonda_anel_mouse_falso_positivo_hover_fill
description: tools/qualidade-tela sondaFoco (foco.mjs) marca "anel de mouse" quando um botão recolore fortemente a BORDA no :hover (ex. Tailwind hover:border-X saturado), mesmo sem nenhum :focus-visible real — falso positivo medido e isolado por fator (bg vs borda). Fix no UsersPage (A04, 30/11/2026).
metadata:
  type: feedback
---

**Achado (portão de qualidade de tela estendido ao admin, 30/11/2026):** `UsersPage` reportava
4 "anéis de mouse" (`aneisDeMouse`) no botão "Desativar"/"Reativar" dos cartões (mobile). Medi
com o próprio `sondaFoco` (não supus): `document.activeElement` nunca era de fato o botão depois
do `mouse.down()` sem soltar — ou seja, **não era `:focus-visible` disparando por clique**. A
sonda mede CONTRASTE DE PIXEL na faixa ±6px da borda (`anel-utils.mjs`, `coberturaPorLado`) entre
"sem mouse" e "com mouse em cima, sem soltar" — e qualquer `:hover` que recolore essa faixa conta
como "anel", de bug ou não.

**Causa raiz isolada por eliminação (testei 4 variantes via `page.addStyleTag` sobrepondo o
`:hover`, reaproveitando `sondaFoco` direto, sem tocar na ferramenta):**
- `hover:bg-danger-fill hover:text-white` (preenchimento sólido, padrão usado em 6+ outros
  arquivos do admin para botões "destrutivos" outline) → `aneisDeMouse` dispara, cobertura ~1 nos
  4 lados (o fundo inteiro muda perto da borda).
- Troquei para `hover:bg-danger/10` (tingido, mesmo tom do badge "Desativado" da própria tela) →
  **ainda disparava**, mas só porque eu tinha somado `hover:border-danger` (borda saturada) ao
  mesmo tempo.
- Isolei: `hover:bg-danger/10` SOZINHO (borda sem mudar) → `aneisDeMouse: 0`. `hover:border-danger`
  SOZINHO (bg sem mudar) → disparava igual ao original (cobertura topo/base = 1). **A borda é o
  fator decisivo** — é exatamente a faixa que a sonda mede, então qualquer saturação de borda no
  hover bate o limiar (`COBERTURA_MAXIMA_MOUSE = 0.5`), enquanto um tingido de FUNDO ~10% fica
  abaixo.

**Correção:** manter a borda do botão destrutivo constante no hover (`border-danger/40`, sem
`hover:border-*`) e usar só um tingido leve de fundo para o feedback (`hover:bg-danger/10`).
Visualmente ainda dá indicação clara de hover; não se confunde com o anel (`ring-info`, cor e
forma diferentes) — a sonda só não sabia separar "mudança de cor perto da borda" de "anel
reativado"; não é um bug real de foco acendendo no clique.

**Não generalizei para os outros 6 arquivos** que usam `hover:bg-danger-fill hover:text-white`
(`DecisionActions`, `DriverDocumentCard`, `EmailSettingsForm`, `SecuritySettingsPage`,
`DocumentReviewDriverPage`, dialogs) — ficam fora do escopo da tarefa (só A02/A03/A04 no
`screens.config.mjs`) e o gate hoje nem os varre (vivem em rotas de detalhe fora da matriz atual).
Se o portão um dia cobrir essas telas, o mesmo falso positivo vai aparecer — é uma decisão de
padrão único (todo botão "destrutivo outline" usa hover tingido, não preenchimento sólido) para o
Atlas/dono bater o martelo, não algo para eu mudar sozinho em 6 arquivos não pedidos.

Relacionado: [[bug_sonda_contraste_ignora_alpha_fundo_translucido]] (outro caso de sonda com
heurística simples não bastando para o padrão "tingido" do DS), [[project_admin_onda6_padrao_premium]].

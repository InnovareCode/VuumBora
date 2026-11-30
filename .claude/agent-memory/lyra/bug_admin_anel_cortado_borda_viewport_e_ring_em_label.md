---
name: bug_admin_anel_cortado_borda_viewport_e_ring_em_label
description: apps/admin (Vite+React+Tailwind, NÃO importa packages/ui/useFocusRing — é código próprio) tinha 2 causas de "sem indicador de foco": anel outward (ring-2, não-inset) cortado quando o alvo é a última linha/cartão e o navegador rola o foco até a borda da janela; e ring num ancestral (has-[:focus-visible] no <label>) que a sonda não vê porque só segue ancestral para campo de texto. Fix em A02/A03/A04, 30/11/2026.
metadata:
  type: feedback
---

**Contexto importante:** `apps/admin` é SPA React+Vite puro (ver `project_apps_admin_vite_react_spa`,
`project_admin_shell_moda_shop`) — NÃO depende de `react-native`/`packages/ui`, então
`useKeyboardFocusRing`/`focusRingStyle` (RN-only, importa `react-native`) não se aplica
literalmente aqui. O equivalente do admin é a CONVENÇÃO Tailwind já usada em toda a tela:
`outline-none ... focus-visible:ring-2 focus-visible:ring-info` (ring = box-shadow, só acende por
teclado via `:focus-visible` nativo do navegador). Este achado portou o CONCEITO do DS (anel
"inside" para alvo sem folga até a borda) para essa convenção, não importou código RN.

**Achado 1 (A02 `DocumentReviewQueuePage`, A03 `DriverApplicationsListPage`):** o `<Link>` da
última linha da tabela, em telas estreitas/baixas, media cobertura do anel `topo:1 base:0
esquerda:1 direita:1` — só a BASE sem indicador. Causa: o ring padrão do Tailwind (`ring-2`, sem
`ring-inset`) desenha por FORA da caixa; quando o navegador rola a página para trazer o alvo
focado para a vista (`scrollIntoView` implícito do foco), a linha fica flush com a borda da
janela e o anel (2px pra fora) é cortado pelo viewport — só acontece em alturas onde a última
linha cai exatamente no fim (320x568, 360x800; não reproduz em 390x844/430x932, onde sobra espaço
abaixo). Mesma classe de bug do RN (`[[bug_chromium_scroller_focavel_sem_anel]]`), causa
diferente (aqui é o VIEWPORT, não um ancestral com overflow).

**Correção:** `focus-visible:ring-inset` nos dois `<Link>` de linha. Testei primeiro
`--tw-ring-inset: inset !important` em TODO `a,button:focus-visible` via `addStyleTag` — quebrou
o `FilterTabs` (cobertura foi a ZERO), porque aquele componente usa outro mecanismo de foco;
reduzi para o seletor exato (`td a:focus-visible`) antes de editar a fonte. **Lição: `ring-inset`
não é seguro como troca cega em toda a tela — testar por componente.**

**Achado 2 (A04 `UsersPage`, checkbox "Ver desativados"):** o `<label>` tinha
`has-[:focus-visible]:ring-2` (ring só aparece quando o `<input>` FILHO ganha foco) — padrão
também usado em `RecoveryCodesPanel` (fora do escopo desta tarefa). A sonda mede o retângulo do
`document.activeElement` (o `<input>` de 20×20, não o `<label>`) e só sobe para um ANCESTRAL
quando o elemento é campo de texto (`foco.mjs`, comentário "só campo de texto pode usar um
ancestral") — checkbox é explicitamente excluído dessa regra. Resultado: o ring real existe (no
label), mas no retângulo medido (o input) a cobertura é quase 0. Correção: ring direto no
`<input>` (`focus-visible:ring-2 focus-visible:ring-info focus-visible:ring-offset-2`), removendo
o `has-[:focus-visible]` do label. Mesmo cuidado vale para `RecoveryCodesPanel` se o gate algum
dia cobrir a tela de login/2FA — não toquei lá (fora do escopo A02-A04).

Relacionado: [[bug_admin_sonda_anel_mouse_falso_positivo_hover_fill]], [[bug_routeinputcard_fundo_sozinho_sem_anel_g22]].

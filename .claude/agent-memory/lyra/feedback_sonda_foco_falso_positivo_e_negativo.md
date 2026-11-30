---
name: feedback_sonda_foco_falso_positivo_e_negativo
description: A sonda automática de foco da ferramenta qualidade-tela (G-22) errou nos dois sentidos na onda 5 (P11/P13) — marcou elementos JÁ corretos como "sem indicador" e deixou passar um botão REALMENTE sem anel. Sempre confirmar com Tab manual + getComputedStyle antes de aceitar ou descartar um achado dela.
metadata:
  type: feedback
---

Em `tools/qualidade-tela/lib/probes/foco.mjs`, o relatório `semIndicadorDeFoco` do P13 (320×568)
apontou 2 elementos: o botão "Voltar" do `ScreenHeader` (16,16,44×44) e a primeira linha do menu
"Meus dados" (16,227,288×50). **Os dois já usavam `useKeyboardFocusRing` corretamente** — confirmei
tabulando de verdade com Playwright e lendo `getComputedStyle(document.activeElement)`: os dois
saíam `outline: solid 2px rgb(255,204,0)`, perfeitamente visíveis. **Falso positivo.**

**E a sonda deixou passar o bug de verdade**: o botão de engrenagem (⚙, `profile-settings-button`,
em `rightSlot` do mesmo `ScreenHeader`) nunca apareceu em NENHUMA lista da sonda (nem em `alvos`,
nem em `semIndicador`) — mas na prova manual ele saía `outline: auto` (padrão do navegador, quase
invisível sobre `#070D18`). Era um `Pressable` sem o hook de foco nenhum (herdado do código
anterior à onda 5). **Falso negativo — pior categoria, porque não aparece em NENHUM relatório.**

Mesmo padrão achou um segundo bug de verdade: `TripHistoryCard` (P11) também era um `Pressable`
sem `useKeyboardFocusRing` — aqui a sonda SIM relatou (`semIndicadorDeFoco`), mas a correlação
"a sonda relatou → é bug real" não é garantida nos dois sentidos, então a prova manual era
necessária mesmo para os achados que a sonda relatou certo.

**Como confirmar na mão** (script ad hoc, fora da ferramenta oficial, mesmo padrão de
[[feedback_bootstrap_sessao_mock_qualidade_tela]]): abrir a rota com `garantirSessaoEDestino` do
próprio `auth-bootstrap.mjs`, depois um laço de `page.keyboard.press('Tab')` + `page.evaluate(() =>
getComputedStyle(document.activeElement))`, logando `outlineStyle`/`outlineColor` de cada parada.
É mais simples e mais confiável que confiar no recorte focado×desfocado da sonda (que já tinha um
achado parecido documentado em [[project_p05_p06_onda3_padrao_premium]]: "sonda sempre 0% de
cobertura" sobre elementos absolutos no mapa — aqui o cenário era outro, sem mapa, e ainda assim
errou nos dois sentidos).

**Causa provável do falso positivo** (não confirmada, só hipótese): a sonda recorta o elemento
HOST (sobe até 5 níveis procurando borda) e compara focado×desfocado por COBERTURA DE PIXEL
MUDADO; num anel fino de 2pt sobre um card/botão grande, a área de pixel realmente alterada pode
cair abaixo do limiar de 60% por lado mesmo com o anel pintando certo — precisa de calibração,
não é tarefa desta fatia.

Ver também: [[bug_webkit_foco_invisivel_em_pressable_anel_compartilhado]] (o padrão
`useKeyboardFocusRing` que resolve o bug de verdade, quando ele existe).

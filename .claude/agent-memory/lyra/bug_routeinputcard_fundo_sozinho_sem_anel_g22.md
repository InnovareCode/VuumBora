---
name: bug_routeinputcard_fundo_sozinho_sem_anel_g22
description: G-22 — EditableRow do RouteInputCard (P03/P04) só tinha backgroundColor como indicador de foco (1,21:1 de contraste, medido pela Íris); faltava o anel do DS. Corrigido com useKeyboardFocusRing/FOCUS_RING, 11,44:1 medido. Achado extra — :focus-visible casa com CLIQUE de mouse em campo de texto (não só teclado), diferente de botão/cartão.
metadata:
  type: feedback
---

**Causa raiz (Íris, G-22, 30/11/2026):** `EditableRow` (dentro de `RouteInputCard.tsx`, usado pela
P03/P04) tratava o foco só com `focused && styles.rowFocused` (`backgroundColor: theme.role.input`)
— sem anel. Contraste medido no navegador: **1,21:1** contra o fundo do cartão, bem abaixo do
mínimo de 3:1. Quem navega por teclado chegava ao campo e não via onde estava. Causa: ao construir
o componente (`bug_routeinputcard_outline_e_texto_fixo`), o comentário original dizia "um anel por
fora ficaria preso entre as duas linhas do cartão" — premissa nunca testada; o campo bloqueado
(`RouteFieldRow` não-editável) já usava `FOCUS_RING` (`focusRingStyle('outside', ...)`) sem
problema, no MESMO cartão.

**Correção:** `EditableRow` passou a usar `useKeyboardFocusRing()` também, somando
`focusVisible && FOCUS_RING` ao `style` do `View` externo (`styles.row`), ao lado do
`rowFocused` que já existia. O `onFocus`/`onBlur` do `RNTextInput` agora também chama
`focusProps.onFocus`/`focusProps.onBlur` — o hook lê `event.target` (o próprio `<input>` focado),
então funciona mesmo o anel sendo desenhado num `View` PAI que nunca recebe foco de verdade.
Medido depois (Chromium, campo "destino" da P04): `outline rgb(255,204,0)` 2px contra
`rgb(17,27,42)` (fundo do cartão) = **11,44:1**. Sonda de foco (`cli.mjs sondas`) confirma
`semIndicadorDeFoco: 0` nas 32 combinações de P03-P06.

**Achado novo, vale para qualquer campo de texto do DS:** diferente de botão/cartão/ListRow (onde
`:focus-visible` só casa com Tab, nunca com clique), em `<input>` o PRÓPRIO NAVEGADOR casa
`:focus-visible` também com clique de MOUSE — medido (Chromium): cobertura do anel 100% tanto após
Tab quanto após `page.mouse.click()` no campo. Isso é esperado e correto para campo de texto (o
cursor precisa de indicador sempre, não só por teclado) — a mesma lógica que já valia pro
`rowFocused` ("qualquer foco"). Não é bug do `isFocusVisibleEvent`; é a heurística nativa do
navegador para elementos editáveis. Não tente "corrigir" isso tornando o anel condicional a mais
alguma coisa — ao reaproveitar `focusRingStyle`/`useKeyboardFocusRing` num `<input>` novo, espere
(e documente) esse comportamento, não assuma que `:focus-visible` = "só Tab" como em botão.

**Verificação do item 2 da mesma missão (ListRow Espaço):** `ListRow` com `toggle` (role `switch`)
só alternava com Enter — mesma causa raiz do `OnlineToggle`/`ConsentCheckbox`
([[bug_rnweb_checkbox_aria_checked_e_espaco]]): RNW só trata Espaço nativamente em role
`button`/`menuitem`. Corrigido com o mesmo padrão `spaceKeyProps`/`onKeyDown` (`Platform.OS==='web'
&& toggle`, com `preventDefault` pra não rolar a página). Confirmado via
`page.keyboard.press(' ')` no `catalogo.tsx` (dev), `aria-checked` alternando true→false→true.

**Verificação do item 3 (varredura P05/P06):** `RideCategoryCard` e `PaymentMethodOption` já
estavam corretos (commit anterior, `53aa4ee`) — `aria-checked` direto + `FOCUS_RING` já presentes,
só sobrava COMENTÁRIO explicando a correção antiga, nenhum `accessibilityState` residual de
estado. `accessibilityState={{ disabled }}` que ainda aparece em `ButtonCore`/`InputCore`/
`LinkButton`/`PinPicker` NÃO é o mesmo bug: `disabled` chega ao DOM pelo `disabled` nativo do
`Pressable` (que o RNW traduz para `aria-disabled` por conta própria), não pelo objeto
`accessibilityState` — só `selected`/`checked`/`busy` dentro dele é que o RNW ignora. Ver
[[bug_rnw_accessibilitystate_nao_vira_aria]].

Relacionado: [[bug_routeinputcard_outline_e_texto_fixo]], [[bug_rnweb_checkbox_aria_checked_e_espaco]],
[[bug_rnw_accessibilitystate_nao_vira_aria]].

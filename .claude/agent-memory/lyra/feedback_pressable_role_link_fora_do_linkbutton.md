---
name: feedback_pressable_role_link_fora_do_linkbutton
description: Compor um `Pressable accessibilityRole="link"` PRÓPRIO fora do `LinkButton` de packages/ui reintroduz o bug já resolvido (Enter não ativa) porque a correção (`linkKeyDownProps`) não é exportada do pacote. Use `role="button"` em vez disso quando precisar de um link estilizado diferente (ex.: cor de `role.danger`).
metadata:
  type: feedback
---

Construí `DangerLinkButton` (link vermelho centralizado, "Excluir conta" — P13, onda 5) reusando
`useKeyboardFocusRing`/`focusRingStyle` exportados de `@vuumbora/ui`, mas com
`accessibilityRole="link"` (copiando a aparência do `LinkButton` do pacote). A sonda automática
(`linksComFalhaDeAtivacao`) achou o problema: no react-native-web, `Pressable
accessibilityRole="link"` SEM `href` vira `<div role="link" tabindex="0">`, e o
`PressResponder` do RNW não chama `onPress` no `keyup` para esse papel (espera um `click` nativo
que só `<a href>` gera) — Tab alcança, Enter não ativa. Causa raiz já catalogada em
[[bug_rnweb_link_role_div_enter_nao_ativa]]; a correção de verdade é `onKeyDown` com a lógica de
`packages/ui/src/linkKeyboard.ts`, usada pelo `LinkButton` — **mas esse arquivo não é exportado
do pacote** (não está em `packages/ui/src/index.ts`), então um composto local em `apps/*` não
pode reaproveitá-lo sem tocar no pacote (fora da fronteira desta fatia).

**Correção que usei:** trocar `accessibilityRole="link"` por `"button"`. No react-native-web isso
sai como `<button>` de verdade, com Enter E Espaço nativos do navegador — sem precisar de nenhum
`onKeyDown` customizado. Também faz sentido semanticamente aqui: "Excluir conta" dispara uma AÇÃO
(abre uma tela de confirmação), não é navegação para outro conteúdo relacionado.

**Regra para a próxima vez:** só use `accessibilityRole="link"` num `Pressable` cru se for
literalmente o `LinkButton` de `packages/ui` (que já tem a correção embutida). Qualquer composto
PRÓPRIO que precise de um visual de link mas não seja esse componente — use `role="button"`.

Confirmado com Playwright: `getByTestId(...)` + `page.keyboard.press('Enter')` focado no elemento
ativa `onPress` com `role="button"`; com `role="link"` sem a correção, não ativa.

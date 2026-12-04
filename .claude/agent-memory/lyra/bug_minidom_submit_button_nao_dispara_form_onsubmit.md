---
name: bug_minidom_submit_button_nao_dispara_form_onsubmit
description: test/helpers/render.ts (apps/admin) — clicar num <button type="submit"> com click() NÃO dispara o onSubmit do <form> pai neste DOM mínimo (ele não simula o comportamento nativo do navegador). Novo helper submit(form) dispara o evento 'submit' direto no form.
metadata:
  type: bug
---

**Sintoma**: `DispatchSettingsForm`/`EditCategoryDialog` usam o padrão `<form onSubmit={handleSubmit}>` +
`<button type="submit">Salvar</button>` (mesmo padrão de `EmailSettingsForm`, nunca testado antes —
achado ao escrever o primeiro teste renderizado para uma tela com ESSE padrão). `click(button(...,
'Salvar'))` não chamava `handleSubmit` nenhuma — nem erro, nem efeito; `calls.save.length` ficava 0.

**Causa raiz**: em navegadores de verdade, clicar num `<button type="submit">` dentro de um `<form>`
dispara automaticamente o evento `submit` do form (comportamento NATIVO do HTML). O `MiniElement` deste
harness não implementa essa ligação — ele só despacha o evento que você mandar (`click`), e nada
propaga `click` → `submit`. Os diálogos JÁ testados antes (`RejectDialog`, `ToggleActiveDialog`, …) usam
`type="button"` + `onClick` direto, nunca dependeram desse comportamento nativo — por isso o gap nunca
apareceu.

**Correção**: novo helper em `test/helpers/render.ts` — `submit(form)` despacha
`new MiniEvent('submit', { bubbles: true, cancelable: true })` DIRETO no `<form>`. Para telas/diálogos
com `<form onSubmit>` + botão `type="submit"`, ache o `<form>` (`findAll(..., el.tagName === 'FORM')`) e
chame `submit(form)` em vez de clicar no botão.

**Como evitar de novo**: ao escrever um teste renderizado para QUALQUER formulário com `type="submit"`
(não só os dois acima — a tela E-mail segue o mesmo padrão e também vai precisar disto no dia que ganhar
teste), use `submit()` desde o início; não perca tempo depurando "por que o clique não fez nada" —
é sempre este gap do harness, não o componente.

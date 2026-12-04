---
name: bug_minidom_input_type_undefined_sem_prop_explicita
description: test/helpers/miniDom.ts (apps/admin) — <input> sem `type` explícito no JSX fica com `.type === undefined`, e o react-dom para de reconhecer o campo como texto; `type()` do harness para de disparar onChange em silêncio. Corrigido defaultando `.type = 'text'` no construtor de MiniElement para tag INPUT.
metadata:
  type: bug
---

**Sintoma**: `TotpField` (`components/auth/CodeField.tsx`) — só manda `inputMode="numeric"`, nunca
`type` — virava um campo "morto" no `node --test`: `type(codeInput, '123456')` escrevia o valor no DOM
(porque o helper seta `.value` manualmente), mas o `aria-disabled` do botão de confirmar continuava
`true` para sempre. Sem erro nenhum — parecia um bug do `StepUpDialog` ou do `TotpField`.

**Causa raiz**: o React trata `type` de `<input>` como PROPRIEDADE do nó (`node.type = …`), nunca via
`setAttribute` (já registrado — `getAttribute('type')` sempre devolve `null` neste DOM mínimo). Num
navegador de verdade, `<input>` SEM o atributo `type` já expõe `.type === 'text'` por padrão da spec
HTML. O `MiniElement` deste harness não implementava esse default: sem `type` no JSX, React nunca
ATRIBUI a propriedade (só atribui quando `props.type != null`), e `.type` ficava `undefined`. O
`ChangeEventPlugin` do react-dom usa `.type` para decidir se o elemento é um campo de texto reconhecido
— com `undefined`, ele deixa de tratar o evento `input` disparado manualmente como mudança de valor, e
`onChange` nunca roda.

**Por que só apareceu agora**: todo campo testado até aqui (`PasswordField`, `NumberField`,
`<input type="radio">` na recusa de documento) sempre tinha `type` explícito no JSX. `TotpField` é o
PRIMEIRO campo testado via `type()` que depende do default implícito.

**Correção**: `test/helpers/miniDom.ts`, construtor de `MiniElement` — `if (this.tagName === 'INPUT')
this.type = 'text';` antes de qualquer `setAttribute`/atribuição do React (que sobrescreve quando o JSX
passa `type` explícito). Resolvido — não modifiquei `CodeField.tsx` (o componente real já se comporta
certo em qualquer navegador; o gap era só do harness).

**Como evitar de novo**: ao testar um campo de texto que você não escreveu (componente de terceiros/DS
já existente), não assuma que `.type` bate com o esperado — confira com um script avulso
(`findAll(...).map(el => el.type)`) antes de gastar tempo depurando o componente.

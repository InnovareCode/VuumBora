---
name: bug_alertdiv_dentro_de_p_do_stepupdialog_intro
description: StepUpDialog embrulha a prop `intro` inteira num <p>; renderizar <AuthAlert> (um <div>) dentro dela é HTML inválido (div dentro de p) e o React avisa erro de hidratação. Criado InlineRejectionNotice (<span role="alert">) para mensagens de recusa dentro do intro.
metadata:
  type: bug
---

**Sintoma**: ao mostrar o erro de negócio (`legal_clearance_pending` etc.) dentro do `intro` do
`StepUpDialog` em `ToggleCategoryDialog`/`GrantLegalClearanceDialog` usando `<AuthAlert kind="error">`,
o `node --test` acusava `In HTML, <div> cannot be a descendant of <p>` com o stack trace apontando para
`StepUpDialog > Dialog > <p className="text-small…">{intro}</p> > AuthAlert > <div role="alert">`. Os
testes passavam mesmo assim (React só avisa, não lança), mas é aviso de hidratação de verdade — ficaria
e poderia virar divergência SSR/CSR se este app algum dia ganhar SSR.

**Causa raiz**: `StepUpDialog.tsx` SEMPRE embrulha `intro` em `<p className="text-small leading-relaxed
text-text-secondary">{intro}</p>` (não é algo que quem chama controla). `AuthAlert` é construído como
`<div role="alert">` — elemento de BLOCO, inválido como descendente de `<p>` (que só aceita "phrasing
content": span, strong, em, a, etc.). Até agora NINGUÉM tinha colocado um alerta de erro DENTRO do
`intro` de um `StepUpDialog` — os outros usos (`EmailSettingsForm`) mostram erro de formulário FORA do
diálogo, nunca dentro do `intro`.

**Correção**: `components/categories/InlineRejectionNotice.tsx` — mesmas cores/padding de `AuthAlert
kind="error"`, mas com `<span role="alert" className="block …">` em vez de `<div>`. `span` é conteúdo de
frase por definição do HTML mesmo com `display: block` via CSS (a checagem de aninhamento do React olha
a TAG, não o CSS computado) — válido dentro de `<p>`.

**Como evitar de novo**: ao passar conteúdo dinâmico (erro, aviso) para a prop `intro` de
`StepUpDialog`, nunca use um componente de alerta baseado em `<div>` — use `InlineRejectionNotice` ou
equivalente. Fora do `intro` (dentro do `<form>` do próprio diálogo, ou de um `Dialog` comum sem
`intro`), `AuthAlert` normal continua certo.

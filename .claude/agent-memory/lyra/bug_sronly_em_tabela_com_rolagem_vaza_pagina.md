---
name: bug_sronly_em_tabela_com_rolagem_vaza_pagina
description: Um `sr-only` (position:absolute) dentro de tabela larga num contêiner `overflow-x-auto` SEM `relative` alargou o documento de 390 para 770 px (usuários do admin). A sonda por elemento não acusou nada. Correção e como medir.
metadata:
  type: feedback
---

**Causa raiz (provada no código antigo, 27/11/2026):** o `<span className="sr-only">Ações</span>` do `<th>` é
`position:absolute`; sem ancestral posicionado, o bloco de contenção dele é a PÁGINA, não o contêiner com
rolagem — então ele não é recortado pelo `overflow-x-auto` e empurra o `scrollWidth` do documento até a posição
estática dele (x=769). Esconder só esse span: 770 → 390. Pôr `position:relative` no contêiner: 770 → 390.
(Uma reprodução isolada com `setContent` sem `<!doctype>` NÃO reproduziu — modo quirks; prove na tela real.)

**Correção:** `relative` em todo contêiner `overflow-x-auto` que tenha conteúdo absoluto (sr-only, caption
sr-only, badge). E, se possível, tabela que cabe sem rolagem (colunas que somem por breakpoint / cartões no celular).

**Armadilha da sonda:** a varredura "elemento além da viewport, fora de contêiner com rolagem" deu 0 culpados
porque considerou o span "contido" pelo ancestral com `overflow`. Para elemento `absolute/fixed`, o que vale é o
bloco de contenção, não o ancestral com overflow. Sempre manter a checagem do `scrollWidth` do documento junto
— foi ela que pegou. Ver [[feedback_checar_overflow_por_elemento]].

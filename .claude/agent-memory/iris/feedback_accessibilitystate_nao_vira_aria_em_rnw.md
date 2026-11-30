---
name: feedback-accessibilitystate-nao-vira-aria-em-rnw
description: nesta versão do react-native-web, accessibilityState={{selected}} NÃO vira aria-selected no DOM — só props aria-* passadas diretas são repassadas (forwardedProps); medir com Tab real não pega isso, precisa olhar o atributo no DOM
metadata:
  type: feedback
---

Testando as abas reais do motorista (onda 5, `BottomTabBar.tsx`), o código passa
`accessibilityState={{ selected: active }}` no `Pressable` de cada aba (`role="tab"`) — mas nenhuma aba
tem `aria-selected` no DOM gerado (nem `"true"` nem `"false"`, o atributo simplesmente não existe).
Conferido em `node_modules/react-native-web/dist/cjs/modules/forwardedProps/index.js`: esta versão do RNW
só repassa pra o DOM as props que já chegam como `aria-*`/`role` direto — não traduz mais
`accessibilityState`/`accessibilityRole` do jeito que versões antigas do RN/RNW faziam. `accessibilityRole`
ainda virou `role="tab"` (isso funciona), mas `accessibilityState.selected` não virou `aria-selected`.

**Como pegar:** Tab real + `getComputedStyle` (a régua de "medir, não deduzir") prova o ANEL DE FOCO visual,
mas não prova o estado semântico pra leitor de tela — isso só aparece olhando o atributo
(`el.getAttribute('aria-selected')`) depois de navegar/clicar. Visualmente tudo parece certo (cor muda,
marca amarela aparece); só falta no DOM.

**Correção provável:** trocar `accessibilityState={{selected: active}}` por `aria-selected={active}` direto
no `Pressable` (ou os dois, pra cobrir nativo e web) — decisão do design system (`packages/ui`), fora do
escopo desta fatia de telas. Pré-existente desde que o `BottomTabBar` foi criado (onda 2); só virou visível
agora que a onda 5 liga abas de verdade a 3 telas do motorista.

Ver [[project-portao-onda5-contas-e-historico-qa]].

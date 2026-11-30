---
name: bug_confirmdialog_pressable_decorativo_quebra_focusfirstdescendant
description: react-native-web já tem armadilha de foco e devolução de foco embutidas no Modal (ModalFocusTrap.js) — não duplicar. E um Pressable "decorativo" (focusable={false}) dentro do Modal quebra o foco inicial, porque `focusable` não existe como prop e TODO Pressable sai com tabIndex (0 ou -1, nunca ausente), e QUALQUER tabIndex é focável por .focus().
metadata:
  type: feedback
---

**Achado 1 (22/11/2026, `ConfirmDialog`/C-03):** `react-native-web`'s `<Modal>` já embute armadilha de foco
E devolução de foco ao fechar — `node_modules/react-native-web/src/exports/Modal/ModalFocusTrap.js`. Ele:
1. Usa "focus brackets" (`div role=none tabindex=0`) antes/depois do conteúdo pra pegar o Tab que tentaria
   escapar e devolver pra dentro (`focusFirstDescendant`/`focusLastDescendant`);
2. Num efeito à parte, grava `document.activeElement` no mount e devolve o foco a ele no unmount.
Eu CONSTRUÍ uma armadilha própria (`useWebFocusTrap`, keydown em `document` + restaurar foco) achando que
faltava. As duas competiam: cada uma tentava focar algo ao mesmo tempo, e o foco pousava por ~250-400ms
(a duração do fade do `ModalAnimation`, `ANIMATION_DURATION=250` em `Modal/ModalAnimation.js`) num lugar
errado (o container do diálogo) antes de assentar no certo. **Removida inteira.** Antes de escrever
qualquer coisa de foco num `Modal` do RNW, leia `ModalFocusTrap.js` primeiro — é provável que já faça o
que você ia construir.

**Achado 2 (o que REALMENTE faltava):** sem nada, `focusFirstDescendant` foca o primeiro elemento focável de
DENTRO do Modal — perigoso quando é o botão de confirmar/destrutivo. Nada de código de foco resolve isso:
só a ORDEM do JSX. Bote o botão seguro (Cancelar) ANTES do botão de ação/destrutivo.

**Achado 3 (bug de verdade, medido, que já existia ANTES da minha armadilha própria):** o scrim e o
Pressable que absorvia o toque dentro do cartão tinham `focusable={false}` — **essa prop não existe** no
`Pressable` do react-native-web (`Pressable/index.js:193-198`: só olha a prop `tabIndex` e `disabled`;
sem elas, `tabIndex` sai `0` sempre — NUNCA ausente). E `.focus()` programático FUNCIONA em qualquer
elemento com `tabindex`, inclusive `-1` (confirmado: `el.focus()` muda `document.activeElement` mesmo com
`tabindex="-1"`). Resultado: o scrim (o PRIMEIRO filho dentro do trap) sempre "ganhava" o
`focusFirstDescendant`, e o foco nunca chegava nos botões de verdade.

**Correção:** trocar os dois `Pressable` decorativos por `View` puro (sem `onPress`, sem toque) — e
**tirar "tocar fora fecha" do componente de propósito**, não só como workaround técnico: um diálogo de
CONFIRMAÇÃO COM CONSEQUÊNCIA (cancelar corrida, sair da conta) não deveria fechar sozinho com um toque
sem querer fora dele. Esc (`Modal.onRequestClose`, já embutido) e os dois botões continuam fechando.

**Como provar de verdade:** Tab repetido com waits generosos (a ativação do trap do RNW só acontece
DEPOIS do fade de entrada terminar, ~250ms+ — medir antes disso dá falso negativo); clicar o botão de
fechar e reler `document.activeElement` em VÁRIOS instantes (0, 20, 50, 100, 200, 400ms) — o foco volta
ao disparador só depois do fade de SAÍDA terminar (~250-400ms), não instantaneamente. Confirmado igual em
Chromium e WebKit.

Relacionado: [[project_f09_onda0_premium_componentes]], [[bug_overlay_sem_focus_trap_escapa_para_fundo]].

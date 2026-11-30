---
name: bug_minheight_magico_redundante_apos_flexgrow_fix
description: Como provar que um minHeight numérico "mágico" (fora da escala de 4pt) ficou redundante depois que o AppShell passou a esticar o wrapper com flexGrow — comparação byte a byte do PNG, não leitura de CSS.
metadata:
  type: feedback
---

**Onde apareceu:** `apps/passenger/app/(auth)/boas-vindas.tsx`, `styles.content: { flex: 1,
minHeight: 480 }` — `480` não bate com nenhum múltiplo da escala de `theme.spacing`
(G-01 do `docs/padrao-premium-telas.md`), e a ficha P01 já listava isso como lacuna #5.

**Por que não dava pra simplesmente apagar e confiar:** o `480` tinha sido posto ANTES da
correção do `bug_appshell_scroll_sem_flexgrow` (18/11/2026) — na época, era plausível que
fosse um workaround necessário pra forçar o wrapper a crescer dentro do `ScrollView`. Depois
daquela correção (`AppShell.scrollFill: {flexGrow:1}`), o `minHeight` virou suspeito de ser
só um resquício — mas "suspeito" não é prova.

**Como provei (sem supor, medindo):**
1. Rodei `node cli.mjs capturar --telas P01` com o código SEM o `minHeight:480` e guardei o
   PNG de `P01-padrao-320x568` (a largura/altura mais apertada, onde um `minHeight` menor
   faria mais diferença se fizesse alguma).
2. Reverti só essa linha (voltei o `minHeight:480`), recapturei a MESMA tela/tamanho.
3. Comparei os dois PNGs **byte a byte** (`a == b` em Python) — **idênticos**. Isso prova que
   nas condições testadas (altura real do device, não uma altura alta artificial) o
   `minHeight:480` não estava mudando nada: a altura disponível já é maior que 480 depois do
   `flexGrow` do `AppShell`, então o "piso" nunca era atingido.
4. Removi de vez, documentei a causa no comentário do código (por que é seguro) e segui com
   as outras larguras (360, 390, 430) confiando na mesma lógica (todas têm MAIS altura que
   320×568, então se 480 era redundante na mais apertada, é redundante nas outras também).

**Lição:** não basta "o número é feio, vou tirar e ver se quebra" nem "parece redundante,
deve estar tudo bem" — comparar o PNG byte a byte antes/depois é barato (um `cli.mjs capturar
--telas X` de cada lado) e dá certeza, não suposição. Útil para qualquer número mágico de
layout suspeito de ser plumbing morto de uma correção anterior.

**Memória relacionada:** [[bug_appshell_scroll_sem_flexgrow]] (a correção que tornou isto
redundante) e [[feedback_medir_expo_web_playwright]] (como medir Expo Web de verdade).

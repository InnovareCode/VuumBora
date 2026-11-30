---
name: bug_pressable_sem_anel_outline_auto_invisivel
description: Pressable sem useKeyboardFocusRing no web fica com `outline: auto 1px rgb(16,16,16)` no Chromium — foco por teclado invisível no fundo escuro. Achado em 6 alvos da P03 e nos cards da P05 (G6, 27/11/2026), que passavam no portão havia ondas.
metadata:
  type: feedback
---

**Sintoma:** Tab + `getComputedStyle(document.activeElement)` na P03 deu `outline: auto 1px rgb(16, 16, 16)` no ☰, no
sino, na pílula de destino, nos 3 atalhos e (na P05) nos `RideCategoryCard`. Anel quase preto sobre `#070D18`: não se vê.
A sonda automática de foco já apontava alguns como `semIndicadorDeFoco` desde 22/11, mas como ela erra nos dois sentidos
([[feedback_sonda_foco_falso_positivo_e_negativo]]), ninguém tinha confirmado na mão.

**Causa raiz:** `Pressable` cru do RN não tem anel próprio; no web o navegador desenha o `outline: auto` padrão, escuro.
O padrão do projeto é `useKeyboardFocusRing()` + `focusRingStyle('outside', raio)` (`@vuumbora/ui`) em TODO Pressable.

**Como evitar:** ao tocar numa tela, rodar o laço de Tab do `scratchpad/g6/foco.mjs` (Tab, ler `outlineStyle` e
`outlineColor` do ativo, marcar o que não for `solid 2px rgb(255,204,0)`) — não só a sonda. Para dois botões no mesmo
componente, extrair um subcomponente (cada um precisa do próprio estado de foco, ex.: `HeaderIconButton`).
Campo de texto em linha (`RouteInputCard`) mostra foco pelo FUNDO da linha, não por outline — "none" ali é o desenho.

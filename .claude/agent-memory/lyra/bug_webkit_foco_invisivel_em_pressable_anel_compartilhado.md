---
name: bug_webkit_foco_invisivel_em_pressable_anel_compartilhado
description: Foco de teclado invisível no WebKit em todo Pressable (botões, Voltar, Mostrar senha, checkbox, abas, linhas de lista) — causa raiz, o hook/estilo compartilhado `useFocusRing`, onde o anel vai (fora x dentro, e a camada própria das abas) e as armadilhas da medição por imagem.
metadata:
  type: feedback
---

**Causa raiz (Q4 → Q6, 22/11/2026):** o contorno padrão do navegador num `<div tabindex=0>`/`<button>` é preto no WebKit: sobre o azul-marinho `#070D18` do app dá
1,08:1 (invisível). Chromium e Firefox desenham contorno claro e bastam. "A imagem mudou" (`Buffer.compare`) não prova foco visível: o contorno preto muda a
imagem e não tem contraste. Só `outline` próprio, por `:focus-visible`, resolve nos três motores.

**Solução (um lugar só):** `packages/ui/src/useFocusRing.ts` — `useKeyboardFocusRing()` (devolve `focusVisible` e `focusProps` com `onFocus`/`onBlur`; vazio fora do
web; a regra é `isFocusVisibleEvent`, o `:focus-visible` do próprio navegador: Tab entra, clique de mouse não) e `focusRingStyle('inside'|'outside', raio)`
(2pt, `ctaBackground`, mesma cor/espessura do foco do `InputCore`). Exportados pelo `index.ts`; `LinkButton`, `ButtonCore`, `ScreenHeader` (Voltar), `PasswordInput`
(Mostrar senha), `ConsentCheckbox`, `BottomTabBar`, `ListMenuRow` (apps/passenger, o hospedeiro do `ToggleSwitch`) e o `AuthHeader` local de cada app (o "Voltar" das telas de login/cadastro, que NÃO é o do `ScreenHeader`) usam.

**Onde o anel vai:** `outside` (vão 2pt) para forma opaca larga com folga até a borda do pai (botões, linha do aceite, linha-cartão): separa do fundo e não toca no
conteúdo. `inside` (offset negativo) para alvo de 44pt com conteúdo pequeno/centrado ou colado na borda do pai (Voltar, Mostrar senha): nunca é cortado.
`borderRadius` do alvo vai junto, senão o anel sai quadrado. Hook não pode ficar dentro de `.map`: extrair o item (`TabButton`, `BackButton`, `VisibilityToggle`).

**Abas (`BottomTabBar`) — o `outline` do Pressable não serviu:** a marca amarela da aba ATIVA (3pt colada na base, mesma cor) e o contador de não-lidas (círculo vermelho
no canto de cima) moram na borda e cobriam o anel: cobertura medida 64% (base) e 88% (topo). Um filho posicionado pinta POR CIMA do `outline` do pai. Solução: camada
própria (`View` absoluta, `borderWidth` 2, recuada 2pt, `pointerEvents:'none'`) como ÚLTIMO filho — o RNW dá `position:relative; z-index:0` a toda `View`, então o irmão
posterior fica acima de tudo, inclusive do contador (conferido pixel a pixel: vermelho, amarelo, vermelho). O contorno do navegador é desligado com
`outlineStyle:'solid'` + `outlineWidth:0` (`outlineStyle:'none'` não existe nos tipos do RN; o `InputCore` usa cast).

**Armadilhas da medição (script de matriz em scratch, recorte focado × desfocado, por lado ≥ 3:1 contra o pixel que estava ali):**
- recorte `w + 2*pad` com `x` clampado em 0 desloca a banda do lado oposto e inventa "lado direito = 0" no alvo que encosta na janela: recortar por `min/max` das bordas;
- cor igual ao detalhe do próprio alvo (anel amarelo sobre marca amarela) NÃO muda o pixel: a métrica "mudou com contraste" reprova mesmo com o anel desenhado — afaste os dois;
- Firefox sem janela não dá a volta no fim da página no Tab: tentar Shift+Tab antes de concluir "não alcançável";
- controle de mouse: `mouse.down()` sem soltar em cima, solta fora (não gera clique/navegação);
- controles negativos: `isFocusVisibleEvent` → `false` (WebKit reprova todos os alvos de Tab) e → `true` (reprova só as verificações de mouse).

**Ainda aberto:** os demais `Pressable` dos apps (cards da Home, chips, cabeçalhos da Home, mapa, avatar, `InfoCard`/`SearchInput`/`StarRating` do ui) não usam o hook e não foram medidos; a mesma regra serve (ou um `outline` global por `:focus-visible` no web). Achar o que falta: `grep -rn "<Pressable"` e comparar com quem importa `useKeyboardFocusRing`.

Relacionado: [[bug_rnweb_link_role_div_enter_nao_ativa]], [[bug_inputcore_foco_invisivel_em_campo_invalido]], [[feedback_checar_overflow_por_elemento]].

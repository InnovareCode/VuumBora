---
name: bug_rnweb_link_role_div_enter_nao_ativa
description: LinkButton role=link (div role=link) não ativava por Enter no web — RNW 0.21.4 trata role=link como "nativo" e espera um click que o div não gera. Causa raiz, convenção (Enter sim, Espaço não), e o achado lateral — o contorno de foco padrão do WebKit é preto sobre fundo escuro (1,08:1).
metadata:
  type: feedback
---

**Sintoma (Q4 da Íris, passada 5 do S1, corrigido 22/11/2026):** em TODO link de texto dos dois apps (`LinkButton` com `role="link"`: "Esqueci minha
senha", "Termos de Uso", "Entrar na minha conta", "Criar conta"...) Tab alcançava, mas Enter e Espaço não faziam nada. Chromium, Firefox e WebKit.

**Causa raiz:** `Pressable` + `accessibilityRole="link"` vira `<div role="link" tabindex="0">` (sem `href` o RNW não usa `<a>`). No
`PressResponder.keyupHandler` (RNW 0.21.4) `role === 'link'` entra em `isNativeInteractiveElement` e o `onPress` NÃO é chamado no keyup, "porque o
navegador vai gerar um click". Num `<a href>` gera; num `<div>` não. `role="button"` não tem o problema (o RNW o renderiza como `<button>` de verdade).

**Convenção (decidida pela convenção, não por gosto):** link nativo ativa com **Enter** (no keydown) e **não** com Espaço, que rola a página — conferido num
`<a href>` real injetado na própria página nos três motores (Enter ativa; Espaço não ativa e `defaultPrevented=false`). WAI-ARIA APG "Link" só lista Enter.
Então: Enter ativa, Espaço não ativa e não é consumido. Diferente do `ConsentCheckbox` (role checkbox: lá Espaço é a convenção e foi acrescentado).

**Correção (`packages/ui/src/linkKeyboard.ts` + `LinkButton.tsx`):** `onKeyDown` só no web e só em `role=link` chama `onPress()` com Enter. Ignora
auto-repeat (`event.repeat`: segurar Enter empilharia a mesma tela N vezes com `router.push`) e Alt+Enter (como o clique com Alt do RNW). Regra pura em
arquivo sem React/RN, para o `node --test` alcançar (`test/linkKeyboard.test.ts`; `tsconfig.test.json` ganhou `src/linkKeyboard.ts`).

**Achado lateral (a prova de "foco visível" por "imagem mudou" estava errada):** o contorno padrão do **WebKit** num `div tabindex=0` é `#000` sobre o
azul-marinho `#070D18` do app = **1,08:1** (invisível), mas `Buffer.compare(focado, desfocado)` dava "diferente". Chromium (branco+preto, 19:1) e Firefox
(azul+branco) estão ok. `LinkButton` ganhou anel próprio só de teclado: `outline` 2pt `ctaBackground`, `outlineOffset: -2` (dentro da caixa de 44pt, não
é cortado por pai com overflow), ligado por `event.target.matches(':focus-visible')` no `onFocus` (não por `focused` do Pressable, que também acende no clique
do mouse). **Prova certa de foco visível:** recorte focado × desfocado e, por lado (topo/base/esq/dir), cobertura de pixels MUDADOS com contraste ≥ 3:1 contra o
pixel que estava ali — `q4_ring.mjs` na sessão. Controle: remover o anel → WebKit reprova, Chromium não (o contorno dele já basta).

**RESOLVIDO no Q6 (22/11/2026):** o mesmo defeito (WebKit: nenhum lado com ≥ 3:1) estava em `ButtonCore`, "Voltar" (ScreenHeader), "Mostrar senha" (PasswordInput),
`ConsentCheckbox`, abas do `BottomTabBar` e linhas de lista (`ToggleSwitch`). A receita do `LinkButton` virou hook compartilhado — ver
[[bug_webkit_foco_invisivel_em_pressable_anel_compartilhado]]. Campos de texto (InputCore) têm anel próprio na borda do wrapper — o roteiro mede o `<input>` interno e
acusa "sem mudança" por artefato de recorte, não achado.

**Armadilha de prova:** o WebKit do Playwright (como o Safari) NÃO alcança `<a href>` por Tab (preferência "Pressionar Tab para destacar cada item"); o `div`
com `tabindex=0` é alcançado. Para a referência nativa, focar por código e só então testar Enter/Espaço. `router.dismissTo` não faz `pushState`: contar
`history.pushState` serve para `router.push`, não para `dismissTo` (olhar `location.pathname`).

Relacionado: [[bug_rnweb_checkbox_aria_checked_e_espaco]], [[bug_inputcore_foco_invisivel_em_campo_invalido]], [[feedback_provar_expo_web_armadilhas_b1]].

---
name: feedback_botao_nativamente_disabled_trava_clique_playwright
description: Um roteiro Playwright que faz locator.click() num botão legitimamente desabilitado (aria-disabled + atributo HTML disabled, padrão do ButtonCore/DS) trava 30s e lança exceção — comportamento correto do navegador/Playwright, não bug do app. Achado em 27/11/2026, M08.
metadata:
  type: feedback
---

**Contexto:** a Íris reprovou a M08 porque "Iniciar corrida" não ficava desabilitado sem o código de
4 dígitos. Corrigido (ver [[project_m06_m10_onda4_padrao_premium]]) com o mesmo padrão já usado em
todo o app: `disabled` do `ButtonCore` (`packages/ui`), que gera tanto `aria-disabled="true"` quanto o
atributo HTML `disabled` de verdade (RNW renderiza o Pressable com `accessibilityRole="button"` como
uma tag `<button>` nativa).

**Armadilha:** um trecho MAIS ANTIGO do próprio roteiro da Íris (escrito quando o botão nunca ficava
desabilitado) fazia `await tid(page, 'start-ride-button').click();` SEM checar `isDisabled` antes —
um clique "cego" pra confirmar que não dava pra iniciar sem código. Depois do conserto, o botão FICA
genuinamente desabilitado nesse ponto do fluxo, e o Playwright (corretamente) recusa despachar um
clique de verdade num elemento com o atributo HTML `disabled` — a checagem de "actionability" trava
por até 30s ("element is not enabled") e lança `TimeoutError`, que aborta o `try` inteiro do roteiro
(sem `catch` por seção), derrubando TODAS as seções seguintes (2 a 5) mesmo sem relação com a M08.

**Isto não é um bug para "resolver" diluindo o `disabled`:** usar só `aria-disabled` sem o atributo
HTML (pra o clique "passar" e o handler então no-opar) seria inconsistente com TODO o resto do app
(M06 Aceitar/Recusar, M08 "Passageiro não apareceu" etc. usam exatamente o mesmo mecanismo) e exigiria
mudar `ButtonCore`/`PressableScale` em `packages/ui` — fora da zona de quase qualquer tarefa de tela.

**Como confirmar sem travar o roteiro real:** nunca `.click()` um alvo sem checar
`isDisabled(locator)` antes (o padrão que o PRÓPRIO roteiro já usa um bloco de código abaixo, pra
outro botão) — `if (!(await isDisabled(loc))) await loc.click();`. Fiz uma CÓPIA do roteiro só pra
confirmar o resto da suíte sem essa trava (nunca editei o arquivo original da Íris) e reportei o
achado para ela corrigir a fonte.

Relacionado: [[project_m06_m10_onda4_padrao_premium]], [[bug_rnweb_link_role_div_enter_nao_ativa]]
(mesma classe: comportamento de navegador que o roteiro precisa respeitar, não um bug do app).

**Vale também para `aria-disabled` SOZINHO (admin, D7, 27/11/2026):** no painel web usei `aria-disabled`
(sem o atributo `disabled`) nos botões de confirmar dos diálogos, de propósito — o foco não cai no
`<body>` durante o envio. O Playwright trata `aria-disabled="true"` como "not enabled" do mesmo jeito e
trava 30 s. Para PROVAR que o clique é inútil, use `click({ force: true })` e confira que nada mudou.

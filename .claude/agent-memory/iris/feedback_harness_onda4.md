---
name: feedback-harness-onda4
description: armadilhas e receitas da QA da onda 4 — tel: só por CDP, toast de erro de dev bloqueia clique, MSYS converte rota, lado-a-lado quebra sem prancha, expo-env.d.ts em worktree nova
metadata:
  type: feedback
---

- **tel: no RN Web vai por `window.location = 'tel:190'`, não `window.open`.** O Chromium headless não loga nada no
  console. Prova que funciona: CDP `Page.enable` + evento `Page.frameRequestedNavigation` (reason `scriptInitiated`,
  url `tel:190`). Reforço: subclasse de `window.URL` no init script registra `new URL('tel:...')` do Linking.
  `window.open` (mapa externo, WhatsApp) se intercepta por init script normal.
- **Toast de erro de dev (`div#error-toast`) intercepta clique** no rodapé e persiste entre rotas do SPA. No MEU
  roteiro: `page.addStyleTag('#error-toast{display:none}')` depois do login — e reportar a causa (é defeito do app).
- **Git Bash converte argumento que começa com `/`** (`/oferta` virou `C:/Program Files/Git/oferta`); com `?` no
  meio escapa. Usar `MSYS_NO_PATHCONV=1` ao passar rota como argumento.
- **`cli.mjs lado-a-lado`/`tudo` quebra** (`path.join(..., undefined)`) quando alguma tela do filtro não tem
  `pranchaArquivo`; rodar `lado-a-lado --telas` só com as que têm prancha.
- **Worktree nova: `npm run check` falha no typecheck do motorista** (`mapbox-gl.css`, TS2882) até o `expo start`
  gerar `expo-env.d.ts`; depois de qualquer Metro subir, passa. Ambiente, não regressão.
- **Mutante que a suíte oficial deixa vivo:** testar a ORDEM das checagens com corpo de formato inválido (não só
  corpo vazio) depois do bloqueio — `{}` cai no ramo "falta" antes do ponto mutado e mascara.
- Regex de "sem endereço" pegou "18,90" do preço: tirar `R$ ...` do texto antes de procurar número de porta.
- Medir posição "em repouso" pela sonda/captura, nunca depois de Tab (o foco rola o elemento para dentro da tela).

- **Nunca `click()` normal num botão que pode estar desabilitado de verdade**: o Playwright espera habilitar até
  estourar (meu roteiro travou assim em 048b4dd). Conferir `aria-disabled`/`disabled` antes; se desabilitado, toque
  forçado curto (`force:true, timeout:3000`) só para provar que nada acontece.
- **"Tem saída?" só conta alvo visível E no topo** (`elementFromPoint` no centro): com `fullScreenModal`, os botões
  da tela de baixo continuam no DOM e enganam um `querySelectorAll`.
- Rodapé fixo novo: medir o que ficou ATRÁS dele em repouso (topo do rodapé x rect do conteúdo principal).

Ver [[feedback-netinfo-web-semrede-nao-chega]], [[project-portao-onda4-corrida-qa]].

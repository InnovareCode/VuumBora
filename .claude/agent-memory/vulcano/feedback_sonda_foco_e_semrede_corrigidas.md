---
name: feedback-sonda-foco-e-semrede-corrigidas
description: Como a sonda de foco (semIndicadorDeFoco) e o sem-rede do tools/qualidade-tela foram corrigidos em 27/11/2026 (achados da Íris no QA do DS c87ac9b) e como provar ferramenta de medição com controle negativo por mutação. Use ao mexer em probes/foco.mjs, anel-utils.mjs, sem-rede.mjs ou em qualquer sonda que compare pixels.
metadata:
  type: feedback
---

**Sonda de foco estava 100% falsa por três defeitos independentes** (achado da Íris; ver a memória dela
[[feedback-sonda-semindicador-tres-causas]]):
- (a) recorte em DPR 2 indexado com retângulo CSS -> `recortarElemento` agora devolve `escala` medida
  (png.width / largura do clip) e `coberturaPorLado` converte rect e faixa (±6 px CSS). Recorte montado à mão
  sem `escala` conta como 1 (mantém os roteiros da Íris que multiplicam por 2 funcionando igual).
- (b) host: laço `for (i<5; i++, host=parent)` termina no 5º ancestral sem borda, ou na barra inteira com
  borda. Agora: anel medido no PRÓPRIO alvo; só campo de texto tenta ancestral (até 3 níveis, envolvendo de
  perto: altura <= +48, largura <= +240) e só se o alvo não passar. Campo de texto fica fora de `aneisDeMouse`
  (o InputCore acende a borda no onFocus, toque incluído — decisão minha, registrada no handoff).
- (c) varredura curta: refoco por `elementFromPoint` caía em outro elemento; mouse no centro do host errado
  também. Agora marca `data-qt-foco` e refoca pela marca; `blur` antes do `mouse.down` (sem isso o
  :focus-visible do Tab continua e o controle de mouse vira falso positivo); navegação no mousedown ->
  reabre e refaz o Tab conferindo a assinatura de cada passo (`varredura.perdeuFio` se não bater).

**Sem-rede não pode "ajudar" o app:** medir primeiro SÓ com `setOffline`, depois o `change` sintético.
Banner só na 2ª medida = `soReageAoChange` (achado), no manifesto, no resumo-sondas e no console.

**Why:** ferramenta de QA que ajuda o app ou mede o lugar errado esconde regressão; a sonda passou ondas
inteiras dando falso sem ninguém notar porque não tinha controle negativo.

**How to apply:** toda correção de sonda vem com um autoteste em página falsa (`page.route`, sem Metro, DPR 2
como o abrirTela) e uma MUTAÇÃO por correção numa cópia da ferramenta (reverter só aquele conserto) que tem
de fazer o autoteste falhar. Comandos: `node cli.mjs autoteste-foco`, `autoteste-semrede`. No Git Bash,
`MSYS_NO_PATHCONV=1` antes de passar rota (`/historico` vira `C:/Program Files/Git/historico`); e
`new URL(import.meta.url).pathname` quebra com espaço no caminho do usuário — usar `fileURLToPath`.

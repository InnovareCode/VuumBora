---
name: feedback-target-crashed-timeout-wrapper
description: rodada longa de Playwright (32+ combinações) pode crashar o Chromium headless ("Target crashed") e travar na limpeza — sempre envolver com `timeout` em background; e dois `cli.mjs sondas` concorrentes no MESMO app piggybackam sem avisar
metadata:
  type: feedback
---

**Sempre envolver uma rodada longa da ferramenta qualidade-tela (`sondas`/`capturar`/
`tudo` com 20+ combinações) com `timeout <N>` quando rodar em background**, mesmo que o
código tenha `finally` cobrindo `browser.close()`/`fechar()` — um "Target crashed" (o
processo do Chromium headless morre de verdade, não é exceção JS normal) pode deixar
`context.close()`/`browser.close()` esperando resposta de um processo que já não existe,
e não dá pra saber de antemão se esse `await` resolve sozinho ou trava para sempre.
Na prova real (30/11/2026, QA do portão admin): 1ª rodada completa (32 combos) crashou
perto do fim e só terminou (com estado limpo, sem porta/processo sobrando) porque eu
tinha envolvido com `timeout 300` — sem isso, não saberia se ia travar o terminal
indefinidamente. Retry sem o crash (2x) confirmou que não é determinístico — ambiente
tinha 40+ `chrome.exe` do desktop concorrendo por recurso.

**Armadilha separada, mais sutil: dois processos `node cli.mjs sondas` visando o MESMO
app ao mesmo tempo não dão erro de porta ocupada — um deles PIGGYBACKA no servidor do
outro, silenciosamente.** `aguardarPronto()` (`dev-server.mjs`) só confere se a URL
responde, não se foi O PRÓPRIO processo filho que abriu a porta. Se eu já tenho uma
rodada em background usando `--host 127.0.0.1 --strictPort` na porta 8203 (admin), e
disparo OUTRO comando em paralelo que também pede uma tela do admin, o `npx vite`
desse segundo processo falha para bindar (porta ocupada) e morre sozinho, MAS
`aguardarPronto` vê a porta já respondendo (pelo PRIMEIRO processo) e segue achando que
subiu a própria instância — o comando termina "com sucesso", só que serviu da sessão do
outro. Inofensivo se os dois já apontam pro mesmo app/estado esperado (foi o que
aconteceu aqui), mas evitar rodar dois comandos que tocam o MESMO app ao mesmo tempo —
nunca interferir num teste em background com outro comando que usa a mesma porta.

Ver também [[project-portao-admin-qualidade-tela-qa]] e
[[feedback-tsx-watch-eaddrinuse-restart-falho]] (outra armadilha de porta ocupada
silenciosa, em contexto diferente).

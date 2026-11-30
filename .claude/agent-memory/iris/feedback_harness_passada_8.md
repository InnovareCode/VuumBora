---
name: feedback-harness-passada-8
description: Armadilhas e receitas do meu harness na passada 8 — expo export --dev quebra ao servir estático (usar expo start --web), decode quoted-printable precisa remontar bytes UTF-8, separar cabeçalho/corpo por CRLF não por \n\n, CORS localhost x 127.0.0.1, page.goto() perde sessão web (memória), disco cheio no scratchpad compartilhado
metadata:
  type: feedback
---

Contexto: [[project-s1-passada-8-qa]].

**`expo export --dev` + servidor estático próprio = tela vermelha em QUALQUER rota.** "Requiring unknown module
847" ao navegar, inclusive na raiz `/`. Reproduzido também no commit ANTERIOR ao F02 (baseline), então não é bug
da fatia — é uma peculiaridade de servir um export `--dev` estaticamente nesta máquina/versão do Expo. **Solução
que funcionou: `npx expo start --web --port <porta> CI=1` (Metro vivo de verdade)** em vez de exportar e servir.
Mesmas variáveis de ambiente valem (`VUUMBORA_BUILD_PROFILE`, `VUUMBORA_IDENTITY`, `EXPO_PUBLIC_API_URL`). Isolar
a causa: copiar só `app/`, `src/` e `metro.config.js` de um commit anterior PARA DENTRO da mesma cópia (mesmo
`node_modules`) é mais rápido que `git archive` + `npm ci` de novo quando o lockfile não muda — `rm -rf` as pastas
de destino ANTES do `cp -r` (copiar por cima de uma pasta existente aninha `app/app/...`).

**Decodificar quoted-printable "na mão" tem que remontar BYTES antes de interpretar como texto:** fazer
`String.fromCharCode(parseInt(hex,16))` par a par (sem `Buffer`) quebra qualquer caractere multibyte UTF-8 (`"é"`
= `=C3=A9` vira dois pontos de código soltos, não uma letra). Certo: acumular os bytes decodificados num array e
só no fim `Buffer.from(bytes).toString('utf8')`.

**Separar cabeçalho do corpo do e-mail por `indexOf('\n\n')` falha quando a mensagem usa CRLF** (`\r\n\r\n`, o
padrão de `nodemailer`/RFC): a busca por duas quebras `\n` adjacentes não acha nada (`\r\n\r\n` tem um `\r` entre
os dois `\n`), e o "corpo" vira a mensagem inteira — um regex de 6 dígitos então casa com o TIMESTAMP do endereço
de e-mail de teste (que também tem 6+ dígitos) em vez do código de verificação de verdade, e o 400 que vem depois
não deixa óbvio o motivo. Separar com `/\r\n\r\n|\n\n/` (ou normalizar primeiro). Os dois bugs (este + o do
parágrafo anterior) juntos produziram um valor "plausível" (6 dígitos) que passava despercebido até o `verify`
devolver 400.

**CORS: `127.0.0.1` e `localhost` são origens DIFERENTES para o navegador.** Testar em `127.0.0.1` com
`ALLOWED_ORIGINS=http://localhost:...` (ou vice-versa) bloqueia silenciosamente — o erro não aparece na resposta,
só no evento `console` (`error`) e em `requestfailed`; sem escutar os dois a falha parece "o formulário não
avança" sem pista nenhuma.

**`page.goto()` para outra rota é RECARREGAMENTO completo numa SPA React Native Web — perde a sessão** (que no web
é só memória, por desenho A3, até em `http`). Qualquer navegação que precise preservar sessão tem que ser por
CLIQUE (client-side, Expo Router), nunca por `page.goto()`. Isso vale tanto pra testar "a sessão sobrevive" quanto
pra qualquer fluxo de múltiplas telas pós-login.

**Telas antigas ficam montadas por baixo da pilha do Expo Router** (mesma lição da passada 5): um seletor por
`testID` pode "resolver para 2 elementos" e o Playwright espera o PRIMEIRO (que pode estar escondido) ficar
visível — trava até o timeout. Mais simples que filtrar por visibilidade: abrir uma ABA/PÁGINA NOVA do Playwright
para cada sub-fluxo que não precisa da sessão anterior, em vez de reaproveitar a mesma página indefinidamente.

**Disco cheio no scratchpad compartilhado entre passadas:** o `scratchpad` desta sessão acumulava pastas
`iris2`...`iris7` de passadas JÁ REPORTADAS (docs já escritos, memória já salva) — `npm ci` começou a falhar com
`ENOSPC` sem aviso óbvio da causa real (disco em 100%, 0 bytes livres). `df -h "C:/"` logo no início de qualquer
sessão longa que vá rodar `npm ci`/Postgres/exports grandes evita descobrir isso tarde; apagar as pastas de
passadas próprias já concluídas (nunca as de outros agentes: `vega-*`, `lyra-*`, `pg-vega` etc. no mesmo
`scratchpad`) libera espaço rápido (~9 GB desta vez).

**Resolver o perfil de build sem `--dev` nem `VUUMBORA_BUILD_PROFILE=production` força `NODE_ENV=production`
internamente no `expo export`**, que conflita com `VUUMBORA_BUILD_PROFILE=development` e aborta
("com NODE_ENV=production"); isso é VERDADE mesmo passando `NODE_ENV=development` no `env` do processo (o próprio
Expo sobrescreve). Sempre usar `--dev` junto de `VUUMBORA_BUILD_PROFILE=development`, ou deixar o perfil resolver
sozinho via `NODE_ENV` sem declarar o `VUUMBORA_BUILD_PROFILE` explícito.

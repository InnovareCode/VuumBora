---
name: feedback-ferramenta-qualidade-tela-export-quebrado
description: tools/qualidade-tela "exportar"+"capturar" quebra em toda rota não-raiz (export --dev servido estático); workaround é capturar contra Metro vivo
metadata:
  type: feedback
---

`node cli.mjs exportar` (Expo SDK 58, `expo export --platform web --dev`) gera um bundle que depende de um Metro
vivo para resolver as rotas carregadas de forma assíncrona (lazy routes do expo-router) — servir isso como arquivo
estático (o jeito que `capturar`/`sondas`/`comparar`/`lado-a-lado` fazem hoje) quebra com "Requiring unknown
module NNN" em QUALQUER rota que não seja a inicial, nos dois apps. Reproduzi 100% das vezes, inclusive em `main`
puro sem nenhuma fatia em cima — não é regressão de código, é limitação do pipeline de export desta ferramenta
(confirmado também pelo Atlas/outra Íris na passada 8, mesmo achado).

**Como saber que é isso e não um bug de verdade:** o console do navegador mostra
`WebSocket connection to 'ws://.../hot' failed` e `Expo Router could not load the layout... Check the network
connection and that the bundler is running` — é o próprio runtime do dev bundle avisando que espera um packager
vivo.

**Workaround que funciona (validado):** `expo start --web` (Metro vivo) com `VUUMBORA_BUILD_PROFILE=development`,
e apontar os MESMOS módulos da ferramenta (`capture.mjs`/`run-sondas.mjs`/`compare.mjs`/`side-by-side.mjs`, as 5
sondas de `probes/`) para a URL do Metro em vez do servidor estático próprio — só troca a origem da página, o
resto do código da ferramenta reaproveita 100%. Controle que fiz antes de confiar nisso: capturei código ANTIGO
(pré-fatia) pelos dois caminhos (export estático de uma linha de base já existente vs. Metro vivo) e bateram pixel
a pixel — o método não introduz diferença.

**Portas:** cada app precisa do seu próprio `expo start --web --port <N>` (processos separados); escolher fora da
faixa que outras Íris em paralelo estejam usando (ver instrução de cada rodada), e sempre > 4480 por padrão deste
projeto. Matar os processos (`taskkill`/porta) ao terminar — eles não encerram sozinhos.

**Nunca rodar esse `expo start --web` com `CI=1` no ambiente.** Confirmado na reabertura (22/11/2026, aviso do
Atlas): com `CI=1` setado, o bundle da primeira rota trava e a captura nunca sai do zero (o `waitForFunction` do
`innerText` estoura o timeout). Usei `env -u CI ...` antes do comando pra garantir que nenhuma variável herdada do
shell (de outra ferramenta do projeto que desliga o watch do Metro com `CI=1`) vazasse pra essa chamada.

O Vulcano vai consertar a ferramenta em paralelo (não editei `tools/qualidade-tela/` do repositório real por
pedido do Atlas). Quando ela for corrigida, os módulos `capture.mjs`/`run-sondas.mjs` provavelmente vão ganhar uma
opção de apontar para um Metro vivo nativamente — conferir antes de reinventar o workaround de novo.

**ATUALIZAÇÃO (portão onda 1, 22/11/2026): o Vulcano corrigiu de verdade.** `tools/qualidade-tela/lib/dev-server.mjs`
agora sobe e derruba o próprio `expo start --web --port <fixa>` (8201 passageiro / 8202 motorista por padrão,
override por `QUALIDADE_TELA_PORTA_*`) — `capturar`/`sondas` chamam isso sozinhos, não precisa mais do workaround
manual (`onda0-live.mjs` fora do repositório) registrado acima. **E ele usa `CI=1` por dentro, de propósito** (só
desliga o file-watching/Fast Refresh de uma captura única) — isso NÃO contradiz o aviso "nunca CI=1" acima: aquele
aviso era sobre MIM rodando `expo start --web` manualmente herdando `CI=1` do shell (problema real, reproduzido);
este `CI=1` é interno, isolado, e testado pelo Vulcano. **Não confundir os dois cenários:** ao usar a ferramenta
oficial (`node cli.mjs capturar/sondas/...`), não setar `CI=1` no MEU shell, mas não é preciso temer o `CI=1` que a
ferramenta mesma usa por dentro — funcionou limpo em 40+ capturas e nas sondas na passada da onda 1.

Ver também [[project-portao-onda0-brandlogo-regressao]], [[project-portao-onda1-telas-de-entrada]].

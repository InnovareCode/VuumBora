---
name: feedback-portao-semrede-links-e-concorrencia
description: Três falhas do portão de qualidade de tela achadas pela Íris na onda 4 (sem-rede não chegava à tela, sonda de links com router.replace, lado-a-lado sem prancha) + a armadilha do waitForFunction e como testar a ferramenta com outros agentes usando-a ao mesmo tempo
metadata:
  type: feedback
---

**1. `context.setOffline(true)` não chega ao NetInfo web no Chromium.** O
`@react-native-community/netinfo` 12 (web) escuta SÓ `navigator.connection` "change" quando
essa API existe (Chromium tem); `setOffline` só dispara `offline` no `window`. Corrigido
em `tools/qualidade-tela/lib/sem-rede.mjs`: depois do `setOffline`, disparar
`navigator.connection.dispatchEvent(new Event('change'))`. O banner aparece na hora (medido:
0 ms, o NetInfo notifica de forma síncrona). A ferramenta grava `semRede.bannerVisivel` no
manifesto e no resumo das sondas.
**Why:** todo "sem-rede" de ondas anteriores era a tela online com outro nome — e eu mesmo
documentei isso como "a tela ainda não reage" em vez de desconfiar da ferramenta.
**How to apply:** captura de estado só vale com a prova do estado NA TELA (o banner), não com
"chamei a API do Playwright". Ver [[feedback-netinfo-web-semrede-nao-chega]] (memória da Íris).

**2. `page.waitForFunction(fn, { timeout })` ignora o timeout.** O 2º parâmetro é o
ARGUMENTO da função; as opções são o 3º (`fn, null, { timeout }`). O bootstrap pedia 90 s e
rodava com o padrão de 30 s. Corrigido em `auth-bootstrap.mjs` e no novo `abrir-tela.mjs`.
**How to apply:** em todo `waitForFunction`, conferir que há 3 argumentos quando há opções.

**3. Sonda que navega e desfaz com `goBack` quebra com `router.replace`.** Sem volta, as teclas
seguintes rodavam na tela de destino e o link saía `controleInvalido` falso (P07b, P10). Agora
a sonda recebe `reabrir()` e, quando a página não volta ao ponto de partida (URL + link
presente), a tecla seguinte roda em página nova. Tecla não medida = `null` =
`controleInvalido`, nunca aprovada por omissão. Controle negativo permanente:
`node cli.mjs autoteste-links` (página falsa por `page.route`, sem Metro, ~10 s) — link
"replace", link que ativa por Espaço, link morto. Mutação conferida: com o `reabrir`
desligado numa cópia da lib, o autoteste reprova.

**4. Concorrência: outras agentes rodam a ferramenta ENQUANTO eu a edito.** Em 27/11/2026 as
Lyras rodavam `capturar` nas portas padrão (8201/8202) com o código que eu estava mudando.
**How to apply:** testar com `QUALIDADE_TELA_PORTA_PASSAGEIRO/MOTORISTA` em outras portas
(8211/8212) e `QUALIDADE_TELA_SAIDA_DIR` no scratchpad, nunca na `.saida` delas; e não deixar o
arquivo com sintaxe quebrada entre duas edições (escrever o arquivo inteiro de uma vez).
Captura que mostra o overlay "Uncaught Error" pode ser a obra em andamento delas (a P08
offline quebrou por `EmergencyCallRow is not defined` com `corrida.tsx` editado no meio da
minha rodada) — conferir o mtime do arquivo do app antes de culpar a ferramenta.

**5. Harness:** comando em primeiro plano vira segundo plano depois de ~180 s, e `sleep` longo é
bloqueado. Para rodada longa: disparar com `&` e conferir com laço `for ... grep; sleep 5`
de até ~165 s por chamada.

---
name: feedback-eventbus-subscribe-concorrente-trava-fechamento
description: Bug real (02/12/2026) — chamar EventBus.subscribe() várias vezes em sequência síncrona (um canal por chamada) faz client.query('LISTEN...') concorrente na mesma conexão dedicada; sob close() no meio, o socket fica em half-close PERMANENTE e trava node --test sem erro nenhum. Ler antes de assinar mais de um canal no mesmo EventBus, ou de debugar "suíte trava sem erro" envolvendo jobs/event-bus.ts.
metadata:
  type: feedback
---

## Sintoma

`node --test` roda a suíte inteira do `apps/api`, todos os testes de UM arquivo passam (ex.:
`admin-document-review.test.ts`, 23/23), e o PROCESSO nunca encerra — sem nenhum erro impresso. Só
aparece ao rodar a suíte inteira ou aquele arquivo isolado; testes individuais do `realtime/**` passam
sempre (porque cada um fecha o próprio app bem rápido, sem o tempo de vida mais longo de um `before()`
de arquivo inteiro).

## Causa raiz

`jobs/event-bus.ts::subscribe()` (antes da correção) registrava cada canal NOVO com um
`client.query('LISTEN ...')` DISPARADO sozinho (`void initialConnect.then(() => client.query(...))`),
sem awaitar o anterior. `apps/api/src/realtime/route.ts` é o PRIMEIRO consumidor a assinar MAIS DE UM
canal no mesmo `EventBus` (`trip_event`, `trip_location`, `account_revoked`) — as três chamadas de
`subscribe()` corem sincronamente ao montar a rota, e os três `.then()` disparam no MESMO microtask
quando a conexão inicial resolve. `pg.Client.query()` aceita chamadas concorrentes (só avisa
"deprecated", não recusa) — mas se `eventBus.close()`/`client.end()` for chamado enquanto a 2ª ou 3ª
`LISTEN` ainda está na fila interna do driver (não totalmente despachada), o protocolo desincroniza: o
socket entra em half-close (`readyState: 'writeOnly'`) e **nunca recebe o FIN de volta do Postgres** —
fica assim para sempre, sem erro, sem timeout, sem log.

`jobs/queue.ts`/`jobs/runner.ts` nunca pegaram isso porque só assinam UM canal cada.

## Como isolar (receita que funcionou, depois de ~1h tentando o caminho errado)

1. **Bisecção por `--test-name-pattern`** no arquivo que trava: reduzir até o MENOR subconjunto de
   testes que ainda trava (aqui, 1 teste que cria e fecha um SEGUNDO app `buildApp()` dentro do
   `finally`, além do app principal do `before()`). ARMADILHA: `--test-name-pattern` que não casa NENHUM
   teste tem seu PRÓPRIO atraso de ~30-40s não relacionado (artefato do `node:test`, não é o bug) — só
   usar o padrão com pelo menos 1 teste real batendo, senão a bisecção mede a coisa errada.
2. **Instrumentar com `console.error` temporário** em `onClose`/`eventBus.close()` (não adiantou supor,
   só imprimindo "INICIO"/"chamando client.end()"/"RETORNOU"/"FIM" ficou claro que as DUAS chamadas de
   `close()` terminavam com sucesso — ou seja, o código de fechamento em si não travava, e a causa tinha
   de estar em OUTRO lugar: no efeito colateral que `close()` deixava para trás, não na função em si).
3. **`process._getActiveHandles()`** depois do close, com `readyState`/`remoteAddress`/`destroyed` —
   revelou os sockets `writeOnly` que a instrumentação por log não mostraria nunca (log não vê handle
   do event loop).
4. **ARMADILHA que custou mais tempo que o resto todo:** reproduzir com `pg.Client` NU (sem
   `event-bus.ts`, sem `jobs/**`, sem Fastify nenhum) TAMBÉM mostrava 2 sockets `writeOnly` depois de um
   `connect()`+`end()` simples, neste ambiente (Node v26 bleeding edge + esta versão de `pg`) — isso é
   **normal/inofensivo** aqui (script puro sai com código 0 mesmo com eles vivos). Quase me convenceu de
   que o bug não era meu. O que importa não é "o handle existe", é "o handle BLOQUEIA o `node --test`" —
   e isso só acontece com a condição de corrida específica (`close()` no meio de um `LISTEN` ainda não
   despachado), não com qualquer socket `writeOnly` genérico. **Não troque "reproduzi algo parecido" por
   "reproduzi o bug" sem isolar a MESMA condição exata que o relatório original descreveu.**

## Correção (`jobs/event-bus.ts`)

Uma fila (`pendingSubscribeListens: Promise<void>`) que serializa TODO `LISTEN` disparado por
`subscribe()` depois da conexão inicial — cada canal novo encadeia no FIM da fila (nunca dispara
concorrente com o anterior). `close()` agora `await`a essa fila ANTES de chamar `client.end()` — nunca
fecha com um `LISTEN` ainda "no ar". Ver [[project-m5-c6-websocket-realtime]] para o resto da fatia.

**Padrão a repetir**: qualquer `EventBus`/conexão dedicada que aceite MÚLTIPLAS assinaturas numa mesma
conexão — se o código de assinatura dispara uma query por `.then()` independente em vez de uma fila
serializada, o PRIMEIRO consumidor que assinar mais de um canal de uma vez vai achar essa corrida, e ela
só aparece sob `close()` no meio, então um teste rápido/isolado nunca pega — precisa de um teste com
vida mais longa (ou, melhor, de **provar por mutação**: reverter a serialização e confirmar que a suíte
TRAVA de novo, não só confiar que "parece corrigido").

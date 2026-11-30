---
name: feedback-fastify-hook-async-recusa-nao-para
description: Bug real (D4/D5, 27/11/2026) — no Fastify 5.12, hook async que responde 401/403/409 NÃO impede o handler se a resposta não terminou (onSend async, ou conexão derrubada); handler com send() sem return envia 2x
metadata:
  type: feedback
---

**Regra:** todo hook async que recusa usa `refuseAndStop` (ou `stopAfterSend` depois de um helper que já enviou), de
`apps/api/src/lib/early-reply.ts`: espera o fim da resposta e, se ela NÃO terminou (cliente derrubou a conexão), chama
`reply.hijack()`. Handler DEVOLVE o envelope ou `return reply.send(...)`; helper que envia devolve o `reply`.
Nunca `onSend` ASSÍNCRONO novo no contexto público (use `onRequest` síncrono).

**Why:** o Fastify só pula hooks/handler se `reply.sent` (= `kReplyHijacked || raw.writableEnded`) já for true quando o
hook resolve. Com `onSend` async (ou que espera de verdade, ou troca o corpo por stream) a resposta termina depois → o
handler RODA apesar da recusa: portão de aceite respondia 409 e a rota executava. Esperar `finish`/`close` resolve o fluxo
normal mas NÃO o aborto: no `close` prematuro `writableEnded` é false e a ação passa (IMP-1 do Órion). **Correção de uma
afirmação minha errada:** `return reply` SEGURA a cadeia no fluxo normal (Reply é thenable, `Reply.prototype.then` espera
o `eos`), mas também não cobre o aborto. Handler com `send()` sem return: o `wrap-thenable` reenvia se a resposta ainda
não terminou (`ERR_HTTP_HEADERS_SENT` nível 50 a cada requisição) — aconteceu quando acrescentei um 2º onSend async.

**How to apply:** prova de hook exige contexto com `onSend` que CEDE a vez (`await setImmediate`) e, para o aborto,
servidor real (`listen` + `http.request` + `destroy()` enquanto o onSend espera uma porta controlada pelo teste) com
controle negativo — ver `early-reply-hooks.test.ts`. Regressão de envio duplo nas rotas públicas:
`public-routes-async-onsend.test.ts` (opção `rootHooksForTest` do `buildApp`, só teste).
Ver [[feedback-fastify-handlers-antes-do-register]] e [[feedback-fastify-error-handler-statuscode]].

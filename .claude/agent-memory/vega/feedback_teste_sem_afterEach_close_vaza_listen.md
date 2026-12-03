---
name: feedback-teste-sem-aftereach-close-vaza-listen
description: Arquivo de teste com buildApp() num beforeEach sem app.close() correspondente no afterEach vaza uma conexão LISTEN por teste e trava a suíte lentamente (sem erro visível) até esgotar max_connections. Checar sempre ao escrever um teste novo que chama startApp()/buildApp() mais de uma vez no mesmo arquivo.
metadata:
  type: feedback
---

**Causa raiz:** escrevi `beforeEach(async () => { t = await startApp(); })` num arquivo de teste novo
(`admin-operations-settings-route.test.ts`, ~25 testes) sem o `afterEach(async () => { await t.app.close();
})` correspondente — padrão que TODOS os outros arquivos com múltiplos `startApp()` por arquivo já seguem
(`email-settings.test.ts`, etc.), mas que não é imposto por nenhum lint/tipo. Cada `buildApp()` abre, entre
outras coisas, uma conexão dedicada com `LISTEN account_revoked` (infra de tempo real/invalidação) que só é
liberada no hook `onClose` do Fastify — nunca fechado, nunca libera. O sintoma NÃO é um erro: o processo
`node --test` imprime os resultados de TODOS os testes normalmente (verdes), mas trava minutos depois de
terminar de imprimir, sem nunca sair — o event loop fica vivo pelas conexões/threads (bcrypt pool incluso)
dos ~25 apps nunca fechados. `pg_stat_activity` mostrava dezenas de linhas `idle` com `query = 'LISTEN
account_revoked'`, uma por teste.

**Correção:** `afterEach(async () => { await t.app.close(); })` ao lado de todo `beforeEach` que chama
`startApp()`. Depois do fix, o mesmo arquivo roda em ~8s e sai normalmente.

**Como evitar a próxima vez:** ao escrever um teste novo com `beforeEach(... startApp() ...)`, o
`afterEach(... app.close() ...)` é OBRIGATÓRIO no mesmo commit — não só "boa prática", porque o sintoma
(trava sem erro, minutos depois) é fácil de confundir com "o teste está lento" ou "o banco está devagar" e
caro de diagnosticar (fui checar `pg_stat_activity` manualmente). Se um `node --test` de um arquivo novo
imprime os resultados mas não retorna o prompt em segundos, suspeitar PRIMEIRO de app/conexão não fechada,
antes de qualquer outra hipótese.

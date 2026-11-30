---
name: feedback-harness-passada-7
description: Armadilhas e receitas do meu harness na passada 7 — PATH do Bash quebra caminho Windows com dois pontos, loader ESM do tsx precisa de file:// com cygpath -m, Fastify recusa schema.body em rota GET, segredo de teste precisa de entropia real, erro sem handler customizado vira 500 sem pista
metadata:
  type: feedback
---

Contexto: [[project-s1-passada-7-qa]].

**Reaproveitar Node 22 e Postgres de passadas anteriores:** o scratchpad é compartilhado entre sessões da MESMA
conversa de agente, mas pastas `iris`, `iris2`...`iris6` de passadas passadas sobrevivem entre invocações
(provavelmente por não terem sido limpas). Antes de reinstalar o Node 22 do CI, procurar
`find "$SCRATCHPAD" -maxdepth 3 -iname node.exe` — economiza o `npm i node@22` inteiro.

**PATH no Bash (Git Bash/MSYS) quebra com caminho Windows de dois pontos:** `export PATH="C:/Users/.../node22:$PATH"`
faz o Bash cortar em `C` e `/Users/...` como dois componentes de PATH (porque `:` é o separador). Usar sempre a
forma `/c/Users/...` (estilo Unix do Git Bash) ao prefixar o PATH; com `C:/...` o `which node` continua achando o
Node do sistema.

**Loader ESM do `tsx` fora de `node --test`:** `node --import <loader>` exige uma URL `file://`, não um caminho
Windows puro (`ERR_UNSUPPORTED_ESM_URL_SCHEME`). Montar com
`file:///$(cygpath -m "$CAMINHO/node_modules/tsx/dist/loader.mjs")`. E o script importado precisa rodar DENTRO da
pasta que tem o `node_modules` certo (`apps/api/`), senão `fastify`/`pg` não resolvem mesmo com o loader certo.

**Reproduzir `requireAccount` real fora do app completo, pra testar a sondagem do portão isoladamente:**
- `loadAuthConfig()` devolve `null` (sem avisar) se `AUTH_PEPPER`/`AUTH_JWT_SECRET` não tiverem ENTROPIA real —
  `'x'.repeat(32)` não passa; usar `randomBytes(32).toString('base64')`. Sem isso, `makeRequireAccount(null)` quebra
  com `Cannot read properties of null` só na hora de autenticar (erro tardio, não na montagem).
- Fastify **recusa montar** `schema.body` numa rota `GET` (`FST_ERR_ROUTE_BODY_VALIDATION_SCHEMA_NOT_SUPPORTED`):
  simular essa forma do portão escondido com `POST`.
- `schema.params` com `format: 'uuid'` exige o plugin de formatos do AJV (não vem por padrão no Fastify puro) e dá
  500 em vez de 400; trocar por `pattern` (regex) resolve sem precisar registrar nada.
- Sem `setErrorHandler` próprio, qualquer erro de validação ou de hook vira 500 genérico SEM corpo informativo nos
  meus logs — registrar um handler que imprime `err` antes de decidir que "não deu nada" é bug seu.

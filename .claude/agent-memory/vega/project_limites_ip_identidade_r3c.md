---
name: project-limites-ip-identidade-r3c
description: Limites por IP da identidade dos apps em duas classes (credenciais x sessão), teto por /48 em preValidation, código próprio do 400 do refresh, cache do /healthz e negativo do legal, reason do BcryptBusyError, isolamento de contador em rota pública (F01-M1) e classificação de corpo antes de código específico (Q2 passada 6) — onde mora e as armadilhas de teste
metadata:
  type: project
---

Rodada 3c (22/11/2026), calibragem dos limites por IP e baixos B5/B7/B8. O relatório da Órion está em `docs/privado/` (fora do git, de propósito): NÃO copiar o texto dele para cá; aqui ficam só decisões e armadilhas.

**Desenho (`apps/api/src/lib/ip-rate-limits.ts`, usado por `routes/auth-route.ts`, `auth-recovery-route.ts`, `auth-consent-route.ts`):**
- `createIpLimits(app, config)` devolve DUAS fábricas (cada chamada dá contadores novos, por rota): `credentials()` = cota por endereço IPv4 / por /64 (`AUTH_IP_RATE_LIMIT_MAX`, padrão 100) + teto por /48 (`AUTH_IP_RATE_LIMIT_BLOCK_MAX`, 1000); `session()` = SEM cota por rota (vale o global `GLOBAL_RATE_LIMIT_MAX` em env.ts, 100/min por /64) + teto por /48 de 1 min (`AUTH_SESSION_BLOCK_RATE_LIMIT_MAX`, 3000). refresh, logout, logout-all e consents usam `session()`.
- O teto do /48 é um segundo limitador via `app.createRateLimit` num hook em **`preValidation`** (depois do `onRequest` do plugin). Por quê: o que a cota do /64 já recusou não pode gastar o teto do bloco; em `onRequest` ele rodava ANTES e contava o recusado (o mutante `A1-teto-conta-o-recusado` prova). Não dá para empilhar dois `rateLimitRequestHandler` do plugin: o 2º vê `req[rateLimitRan]` e pula.
- Rota SEM `config.rateLimit` herda o global; `config: { rateLimit: false }` tira até o global.
- Os limites GRAVADOS no banco (`AUTH_REGISTER_MAX_PER_IP` 30/h, `AUTH_CODE_REQUEST_MAX_PER_IP` 20/h, par, e-mail) não foram mexidos: são outra camada e o freio de e-mail em massa que o dono escolheu no lugar de CAPTCHA. Em cadastro e pedido de código é ele que manda.
- 429 agora loga `{event:'rate_limited', route}` (padrão de rota, sem IP/query) no `setErrorHandler` do app: o `request completed` do Fastify NÃO traz a rota.
- Decisão registrada em `docs/decisoes-do-dono.md` ("decisão do Atlas, revisável pelo dono") sem detalhar falha.

**B5:** `POST /v1/auth/refresh` com corpo malformado = 400 `invalid_refresh_body`; o `invalid_body` genérico (4xx de transporte via `setErrorHandler`) não encerra sessão. `DEFINITIVE_REFRESH_CODES` em `packages/api-client/src/identity/session-manager.ts` só tem `invalid_refresh_token` e `invalid_refresh_body`; mock, fake server e contrato acompanham.

**B7:** `lib/health-check-cache.ts` (`HEALTHZ_CACHE_SECONDS`, padrão 2, guarda ok E falha, prazo conta do FIM da consulta: contado do início, uma consulta de 5 s com TTL de 2 s nascia vencida). `lib/current-legal-cache.ts` guarda `unavailable` por `min(3 s, TTL)`; erro de banco nunca; TTL 0 desliga tudo.

**B8:** `BcryptBusyError(lane, reason)` com `origin | capacity | closing` (ordem em `takePlace`: closing, origin, capacity). Vai para o log (`bcrypt_busy`, em `auth-http.ts::serverBusy` e no `setErrorHandler` do admin), nunca para o corpo da resposta nem com a chave de origem.

**F01-M1 (rodada 3d do Órion, 22/11/2026) — rota SEM `config.rateLimit` herda o GLOBAL, e isso vale pra rota PÚBLICA também:**
`GET /v1/legal/current` e `GET /v1/auth/me` não declaravam `config.rateLimit` nenhum — e por isso caíam no MESMO
contador global (por /64) que `refresh`/`logout`/`logout-all`/`consents` usam DE PROPÓSITO (a classe "sessão" não
tem cota por rota). Problema: `legal/current` é pública, sem sessão, qualquer um chama — martelar ela esgotava,
para o /64 inteiro, a cota que a renovação de sessão de QUALQUER CONTA daquele bloco precisa. A lição que faltava na
nota acima ("rota sem config herda o global"): isso não é só sobre a classe "sessão" ter ou não cota — é sobre
QUALQUER rota nova, pública ou não, que esquecer `config.rateLimit` acaba competindo pelo MESMO balde de quem
também não declarou. Correção: as duas ganharam `config: { rateLimit: { max: env.GLOBAL_RATE_LIMIT_MAX, timeWindow:
'1 minute', keyGenerator: rateLimitKey } }` — MESMO número do padrão global, só BALDE separado (isolar o contador
não significa necessariamente mudar o volume). Teste da prova: `test/ip-rate-limits.test.ts`, describe `F01-M1`
(esgota uma rota e confirma que `refresh` do MESMO IP não vira 429). Pergunta a fazer ao criar rota nova: "esta rota
tem `config.rateLimit` próprio? Se não, com QUEM ela está dividindo balde?"

**Q2 da passada 6 da Íris (22/11/2026) — código específico de erro exige o CORPO no formato esperado, não só a validação ter falhado:**
`invalid_refresh_body` (o código PRÓPRIO que o app trata como "sessão encerrada") saía também quando o corpo chegava
como `text/plain` ou sem corpo/sem `Content-Type` — casos em que `request.body` nunca chega a ser objeto (confirmado:
`text/plain` dá `typeof body === 'string'`; sem corpo e sem Content-Type dá `typeof body === 'undefined'` — ver a
armadilha abaixo). Um intermediário que mudasse o tipo do corpo ou o removesse não podia ter esse poder. Correção:
`isJsonObjectBody = typeof request.body === 'object' && request.body !== null && !Array.isArray(request.body)` ANTES
de decidir o código — só com isso `true` E o zod falho é que vale `invalid_refresh_body`; o resto cai no `invalid_body`
genérico. Princípio geral: um código de erro ESPECÍFICO (que o cliente trata de forma especial) não pode nascer só de
"o schema rejeitou"; tem que nascer de "o corpo chegou na FORMA esperada e falhou exatamente no que o código promete".
Teste: `test/ip-rate-limits.test.ts`, descrição `B5`, caso `Q2 (passada 6)`.

**Armadilhas de teste (confirmadas aqui):**
- Login repetido do MESMO identificador + IP cai na espera progressiva do par (429 `too_many_attempts`), não na cota por IP: usar identificador novo a cada pedido (e marca por execução, o banco persiste).
- Os pedidos do mesmo IPv4 somam no global (100/min) ENTRE rotas: teste que bate 35 em três rotas do mesmo IP leva 429 do global.
- `text/plain` NÃO dá 415 no Fastify (tem parser embutido); para 415 usar `application/xml`.
- `import './x.js'; process.env[..]=..; import './y.js'` NÃO funciona: imports são içados. Preâmbulo de env precisa de módulo próprio em `test/helpers/` (ou nem usar: o padrão de 2 s do health basta com asserção por relação `consultas <= decorrido/prazo + 1`).
- Heredoc do Bash come crases e `${}` de template literal dentro de `node -e "..."`: a asserção ficou com mensagem vazia sem erro de sintaxe. Gravar com Edit/Write.
- O scratchpad é compartilhado com outras sessões (já havia `mutate.mjs` de outra frente): nomear os arquivos próprios com prefixo.

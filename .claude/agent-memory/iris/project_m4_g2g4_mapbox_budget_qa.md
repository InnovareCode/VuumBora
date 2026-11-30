---
name: project-m4-g2g4-mapbox-budget-qa
description: QA das revisões do M4 G2-G4 (fd1bf40 + 1023f1f) — teto diário do Mapbox, cache off por padrão, cotação versionada/TTL e área de serviço — APROVADO; receita pra provar o teto AO VIVO sem mocks
metadata:
  type: project
---

Candidatas `fd1bf40` (feature) + `1023f1f` (revisão: teto diário, cache off, GPS 15 casas). Postgres 18 recriado do
zero (porta 5499), migrações 0001→0026 rodando na ordem via `prepararBanco` no boot do primeiro teste (nenhuma rodada à
mão). Ambiente de teste e ferramentas: [[project-s1-ambiente-de-teste-e-ferramentas]].

## Veredito: APROVADO

- Suíte da API, banco do zero: **711/711**, 0 falha, 0 skip (711 > os 709 da passada anterior; cresceu com
  `geo-budget.test.ts` e os casos novos em `geo-routes.test.ts`/`quote-routes.test.ts` da revisão).
- `npm run check` na raiz: limpo (boundaries, docker-context, support-channels, sem-cifra, typecheck dos 9 workspaces).
- **Teto diário do Mapbox provado AO VIVO** (não só a suíte): `buildApp()` SEM `geo` (produção real, `geoSetupFromEnv`
  lendo o ambiente), `app.listen` de verdade, `globalThis.fetch` interceptado SÓ na origem `api.mapbox.com` (o resto
  passa para o fetch original). Com `GEO_DAILY_BUDGET_REVERSE=2`: as 2 primeiras chamadas a `/v1/geo/reverse` chamam o
  Mapbox de verdade (contei a URL interceptada); a 3ª e a 4ª dão 503 `geo_unavailable` SEM nenhuma chamada nova, e o
  log tem `geo_budget_exhausted` (engine=reverse, dailyLimit=2) exatamente UMA vez.
- **Cache desligado por padrão provado no mesmo teste**: 2 pedidos ao MESMO ponto (`/v1/geo/reverse`) nunca setando
  `GEO_CACHE_TTL_SECONDS` geram 2 chamadas reais ao Mapbox (se o cache estivesse ligado por padrão, seria 1).
- **Área de serviço**: Midway Mall (dentro da Grande Natal semeada) cota 200; um ponto ao norte da caixa (`lat=-5.0`,
  fora do bbox `south=-6.02,north=-5.66`) dá 422 `outside_service_area` — respostas distintas e corretas.
- **Cotação**: `POST /v1/quotes` dentro da área devolve `fareVersionId` (versionada), `isTestFare: true` (a tarifa
  semeada pela 0026 é de teste, `ALLOW_TEST_FARES=true`) e assinatura. `GET /v1/quotes/:id` fresca dá 200; a MESMA
  linha, envelhecida 301 s no banco, dá 409 `quote_expired`.

## Receita: envelhecer `fare_quotes` sem mock (ela é imutável por gatilho, até para o dono)

`UPDATE fare_quotes ...` direto quebra com 42501 ("cotação emitida é imutável"), mesmo como superusuário — o gatilho
dispara sempre. A suíte oficial (`quote-routes.test.ts`) já resolve isso: dentro de uma transação,
`SET LOCAL session_replication_role = replica` desliga TODOS os gatilhos só naquela transação, e só então o
`UPDATE created_at/expires_at - interval '301 seconds'` passa. Mesma técnica do `resetLegalCatalog` para truncar o
catálogo legal. Sem isso eu teria ficado preso tentando simular vencimento por relógio de app (que aqui NÃO vale: a
validade é lida pelo relógio do BANCO).

## Armadilhas do meu harness nesta rodada

- `deviceSchema.installationId` exige `min(8)`: um id curto (`'iris-1'`) dá 400 `invalid_body` no login SEM dizer qual
  campo — a mensagem genérica mascara isso. Confira o schema (`src/domain/auth.ts`) antes de montar o corpo à mão.
- **Processo trava para sempre se o `assert` falha DEPOIS do `app.listen` e o `catch` não chama `app.close()`**: o
  servidor Fastify mantém o event loop vivo; o script "trava" com CPU quase zero (pareceu hang, não erro). Sempre
  guardar a referência do app num escopo acessível ao `catch` e fechar + `process.exit(1)` nele.
- Saída de `Bash` com `run_in_background` só aparece no arquivo quando o processo TERMINA (buffer), mesmo com `tail`
  no meio do pipe — não é sinal de travamento, é só buffer; confirme com `tasklist`/CPU acumulada antes de supor hang.
- Mandar e-mail em produção é BACKGROUND TASK (`runInBackground`, sem await na resposta HTTP): ler o "enviado" exige
  ou `drainBackgroundTasks()` ou (como fiz) injetar um `MailPort` fake no `buildApp` — isso não quebra o "caminho de
  produção" do Mapbox/geo, que é o que importava provar aqui.

Ver [[project-g2g4-servidor-preco-busca-cotacao-qa]] (passada anterior, suíte 709/709), [[feedback-harness-g2g4]].

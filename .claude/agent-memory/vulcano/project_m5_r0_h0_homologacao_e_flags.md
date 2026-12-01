---
name: project_m5_r0_h0_homologacao_e_flags
description: M5 R0 (prova do WebSocket atrás do proxy real) e H0 (pilha de homologação) — número medido do corte de ociosidade, achado da trava de ALLOW_TEST_FARES que só avisava em vez de bloquear, e por que o banco de homologação precisa ser um Postgres separado (não outro database no mesmo cluster de produção).
metadata:
  type: project
---

01/12/2026. Trabalho de infra, sem acesso ao painel do Easypanel (só Bash/Read/Write/Edit nesta sessão) — tudo que
exige clique no painel foi escrito como roteiro (`docs/homologacao-easypanel.md`), não executado.

## R0 — número medido, não citado

O plano marcava o corte de ociosidade da Cloudflare como "~100s, conferir" (lembrança da Nova, não medido). Medi de
verdade contra um eco WebSocket público JÁ atrás da Cloudflare (`wss://ws.ifelse.io`, confirmado via
`server: cloudflare`/`CF-RAY` no handshake HTTPS) — **~125s** em duas tentativas (125.26s e 125.00s), fechamento
abrupto código `1006` (a borda derruba o TCP, não manda frame de close). **Isto NÃO é a zona vuumbora.com.br** —
hoje `api.vuumbora.com.br` resolve direto para o IP do servidor (confirmado por `nslookup`), não está atrás da
Cloudflare; só `www.` e `admin.` estão. O número de verdade para `api.`/`hml.` só vem depois que a pilha de
homologação subir e alguém (eu, próxima sessão, ou quem pegar o roteiro) rodar
`scripts/r0-ws-proxy-probe.mjs idle` contra ela — com a Cloudflare proxiando esse domínio, se for esse o teste
pedido. De qualquer forma, 20s de batimento (N13) fica bem confortável abaixo de 100-125s.

Script reaproveitável: `scripts/r0-ws-proxy-probe.mjs` (`idle`/`heartbeat`/`reconnect`), e a rota descartável
`apps/api/src/routes/realtime-echo-route.ts` (`GET /v1/_r0/echo-ws`) — dupla trava: nunca em produção
(`NODE_ENV=production`, inclusive ausente) e fora dela só com `ENABLE_R0_WS_ECHO=true` explícito. **Lembrar de
apagar a rota quando a fatia C6 (`/v1/realtime` de verdade) nascer** — não é para convivver com o protocolo real.

## Achado de segurança real (não hipotético): ALLOW_TEST_FARES só avisava, não bloqueava

Antes desta sessão, `geo-config.ts` lia `ALLOW_TEST_FARES` direto do ambiente; `app.ts` só dava `app.log.warn(...)`
quando `NODE_ENV=production` E a flag vinha `true` — o VALOR EFETIVO continuava `true`. Um
`ALLOW_TEST_FARES=true` colado por engano no serviço de PRODUÇÃO (ex.: reaproveitar o `.env` de homologação) deixava
a tarifa de teste cotar de verdade para passageiro real, com o log como ÚNICA defesa. Corrigido com
`apps/api/src/lib/homologation-flags.ts`: ponto único de leitura de `ALLOW_TEST_FARES` E `ALLOW_UNBILLED_TRIPS`
(novo, N17), que FORÇA `false` quando `NODE_ENV=production` (inclusive ausente — mesmo padrão seguro de `env.ts`),
e registra em `forcedOffInProduction` para nunca ficar em silêncio. `/healthz` agora informa os dois
(`testFaresAllowed`/`unbilledTripsAllowed`). Teste de regressão: `apps/api/test/homologation-flags.test.ts`.
**Padrão a repetir:** qualquer flag "só liga em homologação" deste projeto deve passar por este módulo, nunca ler
`process.env` direto — é o jeito de nunca repetir esse gap.

## Achado de infra: por que o banco de homologação precisa ser um Postgres SEPARADO

Cheguei a cogitar só mais um `database` dentro do `vuumbora-banco` que já existe (mais barato). Não serve: a
migração 0012 cria o papel restrito `vuumbora_api` com `CREATE ROLE ... IF NOT EXISTS` — papéis do Postgres são por
CLUSTER, não por banco. Rodando as migrações da homologação no MESMO cluster de produção, a 0012 encontra o papel
já existente (o de produção) e reaproveita — a credencial da API de homologação seria a MESMA de produção.
Decisão registrada em `docs/homologacao-easypanel.md` §0: serviço de Postgres novo (`vuumbora-hml-banco`), mesmo
servidor (D-14 continua valendo — "mesmo servidor" ≠ "mesmo cluster"), cluster próprio.

## Achado de Fastify (confirmado empiricamente, não só lido na doc)

`@fastify/rate-limit` com `global: true` só alcança rotas declaradas DEPOIS do `app.register(rateLimit, ...)` — uma
rota declarada antes, no mesmo contexto raiz, fica **fora** do limite global (hooks de contexto só valem para rotas
registradas depois deles). Provei com um Fastify isolado (4 requisições, `max:2`): rota antes do hook → 4×200;
rota depois → 200,200,429,429. Eu mesmo cometi esse erro registrando a rota R0 antes do `rateLimit` em `app.ts` e
corrigi movendo para depois. **Vale para qualquer rota nova que alguém adicionar em `buildApp()`: registrar DEPOIS
de `app.register(rateLimit, ...)`, nunca antes**, salvo rota que deva mesmo ficar fora do limite global (e aí
documentar o porquê, como já existe para rotas com cota própria).

## O que ainda depende do dono (Easypanel)

`docs/homologacao-easypanel.md` tem o roteiro completo: 3 serviços novos (`vuumbora-hml-banco`,
`vuumbora-hml-api` de `apps/api/Dockerfile`, `vuumbora-hml-worker` de `apps/api/Dockerfile.worker`, novo), domínio
`hml.vuumbora.com.br` com DNS+HTTPS, variáveis (lista completa no documento, nomes não valores). Depois disso, R0
termina de verdade (heartbeat de 30 min, reconexão, e opcionalmente o corte da Cloudflare DESTA zona).

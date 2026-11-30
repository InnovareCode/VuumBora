---
name: project-g2-g4-geo-cotacao
description: Fatias G2-G4 (27/11/2026) — computeFare, /v1/geo/*, /v1/service-area, /v1/categories, /v1/quotes; decisões que o código não explica, o 92/100 honesto da F10 e como provar (Postgres 5494, Mapbox gravado)
metadata:
  type: project
---

Entregue sem commit (o Atlas commita). Contrato: `packages/api-client/src/passenger/geo-types.ts` (K0) + `docs/plano-m3-m4.md` §3.

**API é standalone (Dockerfile só copia `apps/api`): NÃO importa `@vuumbora/domain`.** `computeFare`, ponto-no-polígono e TTL
foram ESPELHADOS em `apps/api/src/domain/geo-fare-rules.ts`; a igualdade é provada por `test/geo-fare-rules-parity.test.ts`,
que carrega o domínio por `import()` de caminho calculado (fora do rootDir do typecheck de propósito). Mudou a regra: os dois.

**Decisões:**
- `computeFare` em BigInt (denominador 300000): meio centavo exato (50 × 1,15 em float dá 57,4999 → 57; o certo é 58). Exige
  metros/segundos INTEIROS: quem cota arredonda a Directions à vista e grava o mesmo inteiro (auditoria refaz a conta).
- `kind=any` (aditivo; padrão segue `address`): UMA chamada, as duas fontes do Mapbox. Lyra deve trocar as 2 chamadas por 1.
- `mapbox_id` da Geocoding v6 tem até 3.000 caracteres e EMBUTE a consulta inteira em base64 (texto, proximidade, caixa): o id
  devolvido é nosso (`gc:`/`sb:` + sha256 curto). Search Box às vezes põe só a cidade em `address`.
- Validade da cotação no RELÓGIO DO BANCO (lê `clock_timestamp()` na transação; CHECK `fare_quotes_ttl` usa o mesmo).
  Directions FORA da transação (pool de 5). Publicação no meio → gatilho 23514 `fare_quotes_version_current` → refaz 1 vez.
- Sem `MAPBOX_SERVER_TOKEN`: busca/pino/cotar 503 `geo_unavailable` (com token e Mapbox falhando: 502). Área e categorias seguem.
- `not_passenger_account` (403) e `unavailable` (503) NÃO entraram em `GEO_QUOTE_ERRORS`: `apps/passenger/src/geo/geoProblems.ts`
  tem `Record<GeoQuoteErrorCode,…>` exaustivo e quebraria (zona da Lyra). Proposto à Nova/Lyra.
- Limite por conta em memória (`lib/account-rate-limit.ts`, janela fixa) DENTRO da rota: o `@fastify/rate-limit` só vê IP.

**F10 pela rota nova = 92/100 pela régua da F10, mas a régua é frouxa** (ver [[feedback-regua-f10-aceita-meia-palavra]]):
falsos positivos vistos a olho: "Rua Teixeira de Freitas"→"Rua Freitas" (Bom Pastor), "Av. Maestro Francisco Castelo
Branco"→"Rua Castelo Branco", "rodoviaria nova"→estação velha da Rua Mermoz, "Condomínio Soul"→"Condomínio Luau".
Falsos negativos: "Rodoviária de Natal"→ponto próprio certo (régua compara rodoviaria×rodoviário), "Petropoles"→Petrópolis.
Erros reais: 6 ruas que o Mapbox não conhece (volta o centro do bairro ou rua trocada). Alias "rodoviaria nova" falta na semente.

**Decisão do Atlas (27/11): resposta REAL do Mapbox NÃO entra no repo** (público; termos da geocodificação temporária). A
gravação fica em `test/fixtures/mapbox/recorded.local.json` (`.gitignore` na própria pasta) e só a amostra da F10 usa — sem
ela o teste PULA com motivo. O CI roda com `test/fixtures/mapbox/synthetic.ts` (respostas INVENTADAS no formato do Mapbox,
chaves montadas pelas mesmas funções do adaptador). Teste de ordem usa candidatos fictícios inline. Rotina `quotes:purge`
(`scripts/purge-fare-quotes.mjs`, trava consultiva, papel restrito basta). Comando de operador DENTRO do contêiner é
`node scripts/<x>.mjs` (ou `npm run x`) SEM `-w` (a raiz da imagem é o próprio apps/api: `No workspaces found`).

**Como provar:** cluster próprio na 5494 (`initdb -A trust -U postgres -E UTF8 --locale=C`, scratchpad), banco
`vuumbora_g3_test`. Gravação real com o token PÚBLICO (como a F10): `node --import tsx
scripts/record-mapbox-fixtures.ts --use-public-token` (206 chamadas) → `recorded.local.json`. E2E do adaptador http contra a API escutando: script no
scratchpad importando por `file:///` (o `pg` por caminho absoluto: fora do repo o nome do pacote não resolve). NÃO rodar o
e2e com a suíte inteira no mesmo banco (deu `code_expired` no cadastro). Ver [[project-k0-contratos-m3-m4]].

**Revisão do Órion (fd1bf40, 0 críticos, 4 importantes; relatório em docs/privado/) e o que foi feito:** teto DIÁRIO
global por motor (`lib/geo-budget.ts`, dia de Natal, em memória: reiniciar zera; esgotado = 503 `geo_unavailable` +
`geo_budget_exhausted` uma vez por dia), cota diária por conta (janela de 24 h, conferida antes de gastar a do minuto),
pino e `near` só perto da caixa da área (0,1°); cache do Mapbox DESLIGADO por padrão (termos); rotas do fixture com
números redondos (os antigos tinham vindo da gravação real — o teste do api-client também tinha cópias, achado meu);
rótulo em NFC recusando C1, direção e largura zero; `/healthz` com `testFaresAllowed`; checklist do M5 no topo do
`quote-service.ts`. O cliente arredonda coordenada a 6 casas; o servidor aceita até 15.
Ainda do dono: plano/acordo com o Mapbox (cache e guarda de posição), política de privacidade (I-4), cron do purge.

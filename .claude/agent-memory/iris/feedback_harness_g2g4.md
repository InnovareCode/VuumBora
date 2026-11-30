---
name: feedback-harness-g2g4
description: Receitas e armadilhas da QA G2-G4 (servidor de geo/cotação) — deslocar o relógio do PROCESSO para separar app x banco, montar a API pelo caminho de produção com fetch do Mapbox desviado, teto de cadastro por IP que persiste no banco, git ls-files HEAD vira pathspec
metadata:
  type: feedback
---

**Relógio do app x relógio do banco (mata o mutante que a suíte deixa vivo):** antes de importar qualquer coisa, trocar
`globalThis.Date` por uma subclasse com `offsetMs` mutável (`new Date()` sem argumento e `Date.now()` somam o deslocamento;
com argumento, intacto). App +10 min: cotação recém-emitida tem de dar 200 e `expiresAt` = `clock_timestamp()` + 300 s;
app −10 min: a vencida no banco tem de dar 409. JWT só confere `exp` (TTL 60 min no harness), então o token sobrevive.
**Why:** envelhecer a linha 301 s (o que a suíte faz) deixa app e banco concordando — o teste passa com qualquer relógio.

**API pelo caminho de PRODUÇÃO com Mapbox falso:** `buildApp` SEM `geo` (usa `geoSetupFromEnv`) e `globalThis.fetch`
desviado só para `https://api.mapbox.com`; as variáveis de geo entram em `process.env` só durante o `buildApp` e voltam.
Assim "cache 0 por padrão" e `ALLOW_TEST_FARES` são provados pelo parser real, não pelo `testGeoConfig`.

**Armadilhas do MEU harness (não eram bug):**
- Cadastro: `AUTH_REGISTER_MAX_PER_IP` = 30/h, contado NO BANCO; tudo sai de 127.0.0.1 e várias execuções somam →
  429 `too_many_attempts` no meio da bateria de mutantes. Fixar `100000` no harness.
- `git ls-files -z HEAD` trata `HEAD` como caminho → 0 arquivos e um "HEAD limpo" falso. Sem argumento.
- Sonda que lê `body.data.x` sem conferir status explode no mutante (vira "exit 1" sem RESUMO, não morte provada).
- Texto curto/genérico da gravação (bairro, nome de rua) casa com tudo; só número >= 5 casas, id e texto longo provam origem.

Ver [[project-g2g4-servidor-preco-busca-cotacao-qa]], [[feedback-harness-passada-7]] (loader tsx via file://).

---
name: project-f10-mapbox-natal-e-postgis
description: F10 — teste de 100 endereços de Natal no Mapbox (Geocoding v6 x Search Box) e confirmação de que PostGIS não está na imagem do banco
metadata:
  type: project
---

Feito em 22/11/2026, `docs/area-de-servico-natal.md` e
`apps/api/scripts/geocoding-sample-natal.mjs`.

**Geocoding v6 (`/search/geocode/v6/forward`) x Search Box
(`/search/searchbox/v1/forward`) não são intercambiáveis.** A v6 é para
endereço postal (rua+número): 75/100 na amostra mista, mas quase perfeita
(100%) nas categorias de rua/endereço puro. A Search Box é para nome de
lugar (POI — shopping, hospital, universidade, monumento): 92% nas
categorias de POI, contra 42-50% da v6 nas mesmas. **Por quê:** a v6, quando
não acha a rua pedida, pode degradar para o centróide do bairro ou até
substituir silenciosamente a rua por outra (ver pitfall abaixo) — ela não é
um buscador de nome de estabelecimento. Recomendação registrada: roteamento
por tipo de busca (campo "endereço" -> v6, campo "procurar lugar" ->
Search Box), e mesmo assim nenhum dos dois é confiável sem o usuário
confirmar visualmente (pino arrastável) — o `match_code.confidence: "high"`
da v6 não prova que a rua certa foi encontrada, só que a resposta é
coerente com ela mesma.

**PostGIS não está instalado hoje** (nem CI, nem — pelo que o repo permite
confirmar — produção). Prova: não existe `docker-compose.yml` no repo; CI
(`.github/workflows/ci.yml`) usa `image: postgres:18` (oficial, não
`postgis/postgis`); o Dockerfile oficial da tag 18/bookworm
(`docker-library/postgres` no GitHub) não instala postgis; nenhuma migração
roda `CREATE EXTENSION postgis` (só `pgcrypto`). Não bloqueia o M4 (teste de
geocodificação é tudo API externa, sem tocar o banco) — só entra se o M5
(despacho) precisar de cálculo geográfico dentro do Postgres.

Ver também [[feedback-match-code-confidence-nao-prova-endereco]].

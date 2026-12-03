---
name: vuumbora-area-centro-declarado-0045
description: Migração 0045 (service_areas.center_lat/center_lng) — onde o mapa abre é valor DECLARADO, nunca meio da bbox nem centroide; backfill genérico só para dado histórico (nunca DEFAULT); ordem alfabética de CHECK controlada por nome
metadata:
  type: project
---

0045_add_service_area_center.sql (03/12/2026). Rollback em `docs/sql/rollback/0045_down.sql`. Próximo número: 0046.

**Por que existe:** o app abria o mapa sem localização/ponto escolhido no meio geométrico da bbox do
polígono — no polígono real da 0026 isso cai a 8,3 km do centro de Natal, em zona rural (o centroide
daria 7,0 km: nenhum atalho geométrico resolve). `center_lat`/`center_lng` são NOT NULL, sem DEFAULT:
toda escrita nova DECLARA o centro, nunca uma fórmula sobre o contorno. Privilégio sem mudança:
`service_areas` continua do operador (só o dono escreve); `vuumbora_api` só LÊ.

**Pitfall real, achado rodando a migração (não hipotético): banco de teste é PERSISTENTE entre
execuções e acumula linhas de `service_areas` de OUTRAS cidades** (fixtures como
`trip-lifecycle-routes.test.ts`, cidade `teste-i1-<random>`). Um backfill só `WHERE city_code = 'natal'`
deixa essas linhas sem centro e o `ALTER COLUMN ... SET NOT NULL` falha com "contains null values" — só
apareceu rodando a migração de verdade contra o banco de teste local, não lendo o SQL. Correção: dois
UPDATEs em sequência — (1) o valor REAL do dono para 'natal' (-5.7945/-35.2110, área 'Grande Natal'); (2)
um backfill GENÉRICO (`WHERE center_lat IS NULL`) para qualquer linha remanescente, usando o meio da
bbox (`(bbox_south+bbox_north)/2`, `(bbox_west+bbox_east)/2`) — só para dado HISTÓRICO que não dá para
perguntar ao dono, nunca como `DEFAULT` da coluna (isso reabriria exatamente o atalho geométrico que a
migração existe para proibir). Mesmo raciocínio de "o que pode ficar impossível no banco fica impossível
no banco" aplicado ao histórico: a trava é para o futuro, o passado recebe o melhor palpite disponível.

**CHECK em ordem alfabética de NOME (reconfirma [[vuumbora-geografia-e-preco]]): dá para ESCOLHER qual
erro aparece primeiro escolhendo o nome.** Primeira versão nomeou a trava de contenção
`service_areas_center_inside_bbox` — alfabeticamente vem ANTES de `center_lat_range`/`center_lng_range`,
então um `center_lat = 999` (fora de -90..90) disparava `center_inside_bbox` (confuso: o problema é a
faixa, não a bbox) em vez do nome preciso. Renomeei para `service_areas_center_within_bbox` ('w' > 'l'):
agora `lat_range`/`lng_range` correm primeiro e só o que sobra dentro da faixa mas fora da área real cai
em `within_bbox`. Provado por mutação real contra o banco (INSERT com `center_lat=999` antes e depois do
rename, comparando `err.constraint`), não suposição.

**Ambos CHECKs de contenção (`bbox_not_degenerate`, 0026, e `within_bbox`, aqui) se protegem igual: `NOT
geojson_polygon_is_valid(polygon) OR (...)` — só avaliam a geometria real quando o polígono já passou a
validação própria (que roda por nome/ordem alfabética depois, mas o guard evita depender disso).**

**Tipo do campo `center` (domínio compartilhado + apps/api standalone + api-client): `{ lat, lng }`
inline, NUNCA `GeoPoint` (`{latitude, longitude}`) do domínio.** Decisão deliberada: o resto do contrato
de geografia do app inteiro usa `lat`/`lng` (`ReverseGeocodeResult`, `GeoSearchResult`, `QuotePoint`,
`PointLatLng` em `apps/api/src/domain/geo-fare-rules.ts`) — `GeoPoint` é só para as funções PURAS de
geometria (`isPointInServiceArea` etc.), nunca para o que trafega na API. Usar `GeoPoint` por reflexo
("é o tipo de ponto do domínio") quebraria o parser do `http-adapter` silenciosamente: o wire manda
`{lat,lng}`, um parser esperando `{latitude,longitude}` devolveria sempre `null`/`unknown`.

**Prova empírica:** aplicado, revertido e reaplicado contra `vuumbora_api_test` (Postgres local) com
`npm run migrate`/rollback manual; mutação ao vivo confirmou as 3 travas (`center_within_bbox`,
`center_lat_range`, `23502` NOT NULL) com os nomes certos. Suíte INTEIRA de `apps/api` (923 testes, 237
suítes, 0 falha) e `@vuumbora/api-client` (577 testes, 0 falha) rodadas do zero depois da mudança, exit
code lido de arquivo. `route-coverage-gate`: 93 rotas, 96 chaves, zero dívida nova (GET /v1/service-area
continua exercitada por requisição HTTP real). Typecheck limpo em `@vuumbora/domain`, `@vuumbora/api-client`
e `@vuumbora/api`.

Ver [[vuumbora-geografia-e-preco]] (0026, service_areas original, CHECK alfabético) e
[[vuumbora-config-painel-0039-0044]] (por que `service_areas` continua do operador nesta onda, não GRANT
por coluna).

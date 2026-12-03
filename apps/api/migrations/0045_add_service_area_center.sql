-- Onde o mapa ABRE quando não há localização do passageiro nem ponto escolhido. Hoje o app usa o meio
-- geométrico da caixa (bbox) do polígono — que no polígono real desta área cai a 8,3 km do centro de
-- Natal, em zona rural (o centroide do polígono daria 7,0 km: nenhum atalho geométrico resolve, tem que
-- ser um valor DECLARADO). `center_lat`/`center_lng` são esse valor: quem decide é o dono, pelo painel,
-- não uma fórmula sobre o contorno.
--
-- Trava: o centro precisa cair dentro da PRÓPRIA caixa do polígono da linha (service_areas_center_within_bbox),
-- mesma defesa de `service_areas_bbox_not_degenerate` (0026) — só roda com polígono válido; polígono
-- inválido já é recusado por `service_areas_polygon_valid`, com o nome dela no erro. Faixa de latitude/
-- longitude confere o mesmo intervalo de `curated_places_lat_range`/`curated_places_lng_range` (0026).
--
-- Zero downtime: tabela-catálogo de uma linha por cidade (hoje, uma linha só). `ADD COLUMN ... NULL`
-- (sem reescrita), backfill da linha existente, só então `SET NOT NULL` — nunca `ADD COLUMN NOT NULL`
-- direto, que bloquearia a tabela até validar todo mundo (aqui é inofensivo pelo tamanho, mas o padrão é
-- o mesmo de tabela grande: expandir, popular, só então travar).
--
-- Privilégio: nenhuma mudança. `service_areas` continua sendo do OPERADOR nesta onda
-- (`docs/arquitetura-configuracao-painel.md` §1) — `vuumbora_api` só LÊ (GRANT SELECT da 0026, cobre
-- a tabela inteira; nenhum GRANT novo por coluna aqui).
--
-- Reversão: docs/sql/rollback/0045_down.sql

ALTER TABLE service_areas
    ADD COLUMN IF NOT EXISTS center_lat DOUBLE PRECISION NULL,
    ADD COLUMN IF NOT EXISTS center_lng DOUBLE PRECISION NULL;

-- Centro de Natal (decisão do dono, área 'Grande Natal' semeada na 0026).
UPDATE service_areas
   SET center_lat = -5.7945, center_lng = -35.2110
 WHERE city_code = 'natal' AND center_lat IS NULL;

-- Qualquer outra linha já existente (hoje, só fixture de teste de outra cidade) não tem centro
-- DECLARADO: o meio da caixa é o único valor que dá para inferir sem perguntar ao dono, e só entra
-- aqui, no backfill de dado histórico — nunca como DEFAULT da coluna (toda escrita nova declara o
-- centro; é exatamente o atalho geométrico que esta migração existe para proibir).
UPDATE service_areas
   SET center_lat = (bbox_south + bbox_north) / 2, center_lng = (bbox_west + bbox_east) / 2
 WHERE center_lat IS NULL;

ALTER TABLE service_areas
    ALTER COLUMN center_lat SET NOT NULL,
    ALTER COLUMN center_lng SET NOT NULL;

ALTER TABLE service_areas
    ADD CONSTRAINT service_areas_center_lat_range CHECK (center_lat BETWEEN -90 AND 90),
    ADD CONSTRAINT service_areas_center_lng_range CHECK (center_lng BETWEEN -180 AND 180),
    -- Só para polígono válido (o inválido é recusado por service_areas_polygon_valid, com o nome dela no erro) —
    -- mesmo padrão de service_areas_bbox_not_degenerate.
    ADD CONSTRAINT service_areas_center_within_bbox CHECK (
        NOT geojson_polygon_is_valid(polygon)
        OR (center_lng BETWEEN bbox_west AND bbox_east AND center_lat BETWEEN bbox_south AND bbox_north));

COMMENT ON COLUMN service_areas.center_lat IS 'Onde o mapa abre sem localização nem ponto escolhido (decisão do dono, não a caixa nem o centroide do polígono). Dentro da bbox por construção.';
COMMENT ON COLUMN service_areas.center_lng IS 'Ver center_lat.';

-- Reverte 0045. Rodar com a credencial DONA do banco.
--
-- Remove center_lat/center_lng e os três CHECKs deles. ATENÇÃO: depois disto, o app volta a abrir o
-- mapa no meio geométrico da caixa (bbox) do polígono — o problema que esta migração existia para
-- corrigir (8,3 km do centro de Natal, em zona rural) volta a acontecer até a 0045 ser reaplicada.
BEGIN;

ALTER TABLE service_areas
    DROP CONSTRAINT IF EXISTS service_areas_center_within_bbox;

ALTER TABLE service_areas
    DROP CONSTRAINT IF EXISTS service_areas_center_lng_range;

ALTER TABLE service_areas
    DROP CONSTRAINT IF EXISTS service_areas_center_lat_range;

ALTER TABLE service_areas
    DROP COLUMN IF EXISTS center_lng;

ALTER TABLE service_areas
    DROP COLUMN IF EXISTS center_lat;

DELETE FROM schema_migrations WHERE id = '0045_add_service_area_center.sql';

COMMIT;

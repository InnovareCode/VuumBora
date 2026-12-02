-- Reverte 0036. Rodar com a credencial DONA do banco.
--
-- Remove `final_distance_source` e os dois CHECKs dela. ATENÇÃO: depois disto, `completeTrip`
-- (`driver-service.ts`) continua gravando `final_distance_m`/`final_duration_s` medidos do rastro (o
-- CÓDIGO não volta a copiar da Mapbox só porque a coluna de origem saiu) — só deixa de haver, no banco,
-- um jeito de distinguir corrida medida de corrida sem rastro suficiente. Se a intenção for voltar ao
-- comportamento ANTERIOR (copiar da cotação), isso é mudança de código em `driver-service.ts`, não deste
-- rollback.
BEGIN;

ALTER TABLE trips
    DROP CONSTRAINT IF EXISTS trips_final_distance_source_consistency;

ALTER TABLE trips
    DROP CONSTRAINT IF EXISTS trips_final_distance_source_valid;

ALTER TABLE trips
    DROP COLUMN IF EXISTS final_distance_source;

DELETE FROM schema_migrations WHERE id = '0036_add_trip_final_distance_source.sql';

COMMIT;

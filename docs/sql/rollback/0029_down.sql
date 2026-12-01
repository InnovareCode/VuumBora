-- Reverte 0029. Rodar com a credencial DONA do banco, ANTES de 0028_down.sql (se for descer mais) — esta
-- é a migração MAIS NOVA, desce primeiro.
--
-- APAGA favorito do passageiro, avaliação, alerta de segurança e link de corrida compartilhada. Nenhuma
-- outra tabela perde dado. Exportar antes (avaliação e SOS são histórico/incidente):
--   pg_dump --data-only -t passenger_favorite_drivers -t trip_ratings -t trip_safety_alerts -t trip_share_links ...
BEGIN;

-- 1) Gatilho em `accounts` (cita passenger_favorite_drivers) antes do DROP TABLE.
DROP TRIGGER IF EXISTS accounts_purge_favorite_driver ON accounts;
DROP FUNCTION IF EXISTS passenger_favorite_drivers_purge_deleted_account();

-- 2) Tabelas.
DROP TABLE IF EXISTS trip_share_links;
DROP TABLE IF EXISTS trip_safety_alerts;
DROP TABLE IF EXISTS trip_ratings;
DROP TABLE IF EXISTS passenger_favorite_drivers;

-- 3) Funções dos gatilhos. append_only_block_mutation() NÃO sai aqui: é da 0027 e trip_events ainda a usa.
DROP FUNCTION IF EXISTS trip_safety_alerts_guard();
DROP FUNCTION IF EXISTS trip_ratings_guard();
DROP FUNCTION IF EXISTS passenger_favorite_drivers_guard();

DELETE FROM schema_migrations WHERE id = '0029_create_favorite_rating_and_safety.sql';

COMMIT;

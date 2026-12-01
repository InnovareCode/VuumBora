-- Reverte 0028. Rodar com a credencial DONA do banco, ANTES de 0027_down.sql (se for descer mais) e
-- DEPOIS de 0029_down.sql (se as duas estiverem subindo juntas: 0029 referencia nada daqui, mas a ordem
-- segura é sempre "a mais nova desce primeiro").
--
-- APAGA posição "agora", trilha de localização, candidatura/opt-in por categoria e preferência do
-- motorista. Nenhuma outra tabela perde dado. Exportar antes (trilha de posição é prova de disputa, §11):
--   pg_dump --data-only -t driver_online_state -t driver_presence -t trip_location_points \
--           -t driver_category_eligibility -t driver_preferences ...
BEGIN;

-- 1) Gatilho em `drivers` (cita as três tabelas abaixo) antes de qualquer DROP TABLE.
DROP TRIGGER IF EXISTS drivers_offline_on_exit ON drivers;
DROP FUNCTION IF EXISTS drivers_offline_on_exit();

-- 2) Função de purga (cita trip_location_points) antes do DROP TABLE.
DROP FUNCTION IF EXISTS purge_trip_location_points(INTEGER);

-- 3) Tabelas.
DROP TABLE IF EXISTS driver_preferences;
DROP TABLE IF EXISTS driver_category_eligibility;
DROP TABLE IF EXISTS trip_location_points;
DROP TABLE IF EXISTS driver_presence;
DROP TABLE IF EXISTS driver_online_state;

-- 4) Funções dos gatilhos (depois das tabelas que as usam). append_only_block_mutation() NÃO sai aqui:
-- é da 0027 e pode estar em uso por trip_events (e, se a 0029 ainda estiver de pé, por trip_ratings/
-- trip_safety_alerts também).
DROP FUNCTION IF EXISTS driver_category_eligibility_guard();
DROP FUNCTION IF EXISTS trip_location_points_guard();
DROP FUNCTION IF EXISTS driver_online_state_guard();

DELETE FROM schema_migrations WHERE id = '0028_create_driver_presence_and_eligibility.sql';

COMMIT;

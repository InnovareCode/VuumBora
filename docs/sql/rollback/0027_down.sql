-- Reverte 0027. Rodar com a credencial DONA do banco, ANTES de 0026_down.sql (se for descer mais).
--
-- APAGA toda corrida, oferta, evento de auditoria, exclusão de despacho, PIN/tentativa, chave de idempotência,
-- trabalho e parâmetro de despacho. Nenhuma outra tabela perde dado. Exportar antes (auditoria de corrida e
-- trilha financeira; trip_events é a prova de como cada corrida evoluiu):
--   pg_dump --data-only -t trips -t trip_events -t trip_offers -t trip_dispatch_exclusions \
--           -t trip_pickup_codes -t trip_pickup_attempts -t idempotency_keys -t jobs -t dispatch_settings ...
BEGIN;

-- 1) A FK circular primeiro (trips -> trip_offers), senão o DROP TABLE trip_offers falha.
ALTER TABLE trips DROP CONSTRAINT IF EXISTS trips_current_offer_fkey;

-- 2) Gatilhos e função do PIN (citam trip_pickup_codes/trip_pickup_attempts) antes das tabelas.
DROP TRIGGER IF EXISTS trips_purge_pickup_code ON trips;
DROP FUNCTION IF EXISTS trips_purge_pickup_code();

-- 3) Tabelas, na ordem das FKs (dependentes antes das que elas referenciam).
DROP TABLE IF EXISTS trip_pickup_attempts;
DROP TABLE IF EXISTS trip_pickup_codes;
DROP TABLE IF EXISTS trip_dispatch_exclusions;
DROP TABLE IF EXISTS jobs;
DROP TABLE IF EXISTS dispatch_settings;
DROP TABLE IF EXISTS idempotency_keys;
DROP TABLE IF EXISTS trip_events;
DROP TABLE IF EXISTS trip_offers;
DROP TABLE IF EXISTS trips;
DROP TABLE IF EXISTS trip_status_transitions;

-- 4) Funções dos gatilhos e de purga (depois das tabelas que as usam).
DROP FUNCTION IF EXISTS purge_idempotency_keys(INTEGER);
DROP FUNCTION IF EXISTS trip_offers_guard();
DROP FUNCTION IF EXISTS trips_guard();
-- append_only_block_mutation() é genérica: só sai se nenhuma outra tabela além de trip_events a usar.
DROP FUNCTION IF EXISTS append_only_block_mutation();

DELETE FROM schema_migrations WHERE id = '0027_create_trip_core.sql';

COMMIT;

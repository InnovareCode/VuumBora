-- Reverte 0066. Rodar com a credencial DONA do banco. Os apps voltam a saber da oferta só pela consulta periódica.
BEGIN;
DROP TRIGGER IF EXISTS trip_offers_notify_change ON trip_offers;
DROP FUNCTION IF EXISTS trip_offers_notify_change();
DELETE FROM schema_migrations WHERE id = '0066_notify_offer_changes.sql';
COMMIT;

-- Reverte 0064. Rodar com a credencial DONA do banco, com a API anterior já publicada.
BEGIN;
DROP INDEX IF EXISTS trip_events_driver_cancel_idx;
-- O vocabulário antigo não conhece os motivos novos.
UPDATE driver_online_state SET offline_reason = NULL WHERE offline_reason = 'cancel_limit';
UPDATE driver_presence_periods SET end_reason = 'driver_offline' WHERE end_reason = 'cancel_limit';
UPDATE trip_offers SET revoked_reason = 'cancelled' WHERE revoked_reason = 'taken';
-- Uma pendente por corrida: das rodadas em andamento fica a primeira.
UPDATE trip_offers o SET status = 'revoked', revoked_reason = 'cancelled'
 WHERE o.status = 'pending' AND EXISTS (SELECT 1 FROM trip_offers p WHERE p.trip_id = o.trip_id AND p.status = 'pending' AND p.id < o.id);
ALTER TABLE driver_presence_periods DROP CONSTRAINT IF EXISTS driver_presence_periods_end_reason_valid;
ALTER TABLE driver_presence_periods ADD CONSTRAINT driver_presence_periods_end_reason_valid CHECK (
    end_reason IS NULL OR end_reason IN ('driver_offline', 'missed_offers', 'document_expired', 'suspended', 'under_review'));
ALTER TABLE driver_online_state DROP CONSTRAINT IF EXISTS driver_online_state_offline_reason_valid;
ALTER TABLE driver_online_state ADD CONSTRAINT driver_online_state_offline_reason_valid CHECK (
    offline_reason IS NULL OR offline_reason IN ('missed_offers', 'document_expired', 'suspended', 'under_review'));
ALTER TABLE driver_online_state DROP COLUMN IF EXISTS paused_until;
ALTER TABLE trip_offers DROP CONSTRAINT IF EXISTS trip_offers_revoked_reason_valid;
ALTER TABLE trip_offers ADD CONSTRAINT trip_offers_revoked_reason_valid CHECK (revoked_reason IS NULL OR revoked_reason IN ('cancelled', 'expired'));
COMMENT ON TABLE trip_offers IS 'Oferta de despacho (§3, §2.2). I1/I2 pelos índices únicos parciais abaixo.';
DROP INDEX IF EXISTS trip_offers_pending_per_trip_idx;
CREATE UNIQUE INDEX IF NOT EXISTS trip_offers_one_pending_per_trip ON trip_offers (trip_id) WHERE status = 'pending';
ALTER TABLE dispatch_settings
    DROP COLUMN IF EXISTS offer_batch_size,
    DROP COLUMN IF EXISTS driver_cancel_limit,
    DROP COLUMN IF EXISTS driver_cancel_pause_minutes;
DELETE FROM schema_migrations WHERE id = '0064_offer_batch_and_cancel_pause.sql';
COMMIT;

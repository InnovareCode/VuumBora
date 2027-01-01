-- Reverte 0065. Rodar com a credencial DONA do banco, com a API anterior já publicada. Apaga o histórico de selfies.
BEGIN;
DROP TRIGGER IF EXISTS drivers_withdraw_identity_checks ON drivers;
DROP FUNCTION IF EXISTS driver_identity_checks_withdraw();
DROP TABLE IF EXISTS driver_identity_checks;
ALTER TABLE trip_safety_alerts DROP CONSTRAINT IF EXISTS trip_safety_alerts_kind_valid;
ALTER TABLE trip_safety_alerts DROP COLUMN IF EXISTS kind;
UPDATE driver_online_state SET offline_reason = NULL WHERE offline_reason = 'selfie_required';
UPDATE driver_presence_periods SET end_reason = 'driver_offline' WHERE end_reason = 'selfie_required';
ALTER TABLE driver_online_state DROP CONSTRAINT IF EXISTS driver_online_state_offline_reason_valid;
ALTER TABLE driver_online_state ADD CONSTRAINT driver_online_state_offline_reason_valid CHECK (
    offline_reason IS NULL OR offline_reason IN ('missed_offers', 'document_expired', 'suspended', 'under_review', 'cancel_limit'));
ALTER TABLE driver_presence_periods DROP CONSTRAINT IF EXISTS driver_presence_periods_end_reason_valid;
ALTER TABLE driver_presence_periods ADD CONSTRAINT driver_presence_periods_end_reason_valid CHECK (
    end_reason IS NULL OR end_reason IN ('driver_offline', 'missed_offers', 'document_expired', 'suspended', 'under_review', 'cancel_limit'));
ALTER TABLE driver_settings DROP CONSTRAINT IF EXISTS driver_settings_selfie_interval_range;
ALTER TABLE driver_settings DROP COLUMN IF EXISTS selfie_check_interval_days;
DELETE FROM schema_migrations WHERE id = '0065_driver_photo_and_selfie_check.sql';
COMMIT;

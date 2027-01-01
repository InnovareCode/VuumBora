-- 0064: a corrida chama vários motoristas ao mesmo tempo e quem aceita e cancela demais fica em pausa
-- (decisões do dono, 01/01/2027).
--
-- 1) I1 deixa de ser "uma oferta pendente por corrida": vira uma RODADA de até `offer_batch_size` ofertas. Quem impede dois
--    motoristas de levarem a mesma corrida é a trava na linha de `trips` (aceite, recusa, vencimento e fim da busca travam
--    a corrida ANTES das ofertas) mais `trips.driver_id`, que é um só. I2 (uma oferta por motorista) continua igual.
-- 2) `revoked_reason` ganha 'taken': outro motorista aceitou antes.
-- 3) Pausa por cancelamento: `paused_until` + motivo 'cancel_limit'. Os números são dado do operador, não código.
--
-- Compatível com a API anterior (ela segue oferecendo a um por vez): aplicar ANTES do Deploy.
-- Reversão: docs/sql/rollback/0064_down.sql

ALTER TABLE dispatch_settings
    ADD COLUMN IF NOT EXISTS offer_batch_size            SMALLINT NOT NULL DEFAULT 5,
    ADD COLUMN IF NOT EXISTS driver_cancel_limit         SMALLINT NOT NULL DEFAULT 3,
    ADD COLUMN IF NOT EXISTS driver_cancel_pause_minutes SMALLINT NOT NULL DEFAULT 30;

ALTER TABLE dispatch_settings
    ADD CONSTRAINT dispatch_settings_offer_batch_size_range CHECK (offer_batch_size BETWEEN 1 AND 10),
    ADD CONSTRAINT dispatch_settings_driver_cancel_limit_range CHECK (driver_cancel_limit BETWEEN 1 AND 20),
    ADD CONSTRAINT dispatch_settings_driver_cancel_pause_range CHECK (driver_cancel_pause_minutes BETWEEN 1 AND 1440);

COMMENT ON COLUMN dispatch_settings.offer_batch_size IS 'Quantos motoristas mais próximos recebem a mesma corrida ao mesmo tempo, por rodada.';
COMMENT ON COLUMN dispatch_settings.driver_cancel_limit IS 'Cancelamentos depois do aceite, no mesmo dia (Natal), que colocam o motorista em pausa. Passageiro ausente não conta.';
COMMENT ON COLUMN dispatch_settings.driver_cancel_pause_minutes IS 'Duração da pausa por cancelamento, em minutos.';

DROP INDEX IF EXISTS trip_offers_one_pending_per_trip;
CREATE INDEX IF NOT EXISTS trip_offers_pending_per_trip_idx ON trip_offers (trip_id) WHERE status = 'pending';

ALTER TABLE trip_offers DROP CONSTRAINT IF EXISTS trip_offers_revoked_reason_valid;
ALTER TABLE trip_offers ADD CONSTRAINT trip_offers_revoked_reason_valid CHECK (
    revoked_reason IS NULL OR revoked_reason IN ('cancelled', 'expired', 'taken'));

COMMENT ON TABLE trip_offers IS 'Oferta de despacho (§3, §2.2). Até offer_batch_size pendentes por corrida (0064); uma por motorista (I2, índice único parcial).';

ALTER TABLE driver_online_state ADD COLUMN IF NOT EXISTS paused_until TIMESTAMPTZ NULL;
COMMENT ON COLUMN driver_online_state.paused_until IS 'Pausa por cancelamentos: até este instante o motorista não consegue ficar online. NULL ou passado = sem pausa.';

ALTER TABLE driver_online_state DROP CONSTRAINT IF EXISTS driver_online_state_offline_reason_valid;
ALTER TABLE driver_online_state ADD CONSTRAINT driver_online_state_offline_reason_valid CHECK (
    offline_reason IS NULL OR offline_reason IN ('missed_offers', 'document_expired', 'suspended', 'under_review', 'cancel_limit'));

-- O gatilho da 0061 copia o motivo para o período: sem isto, a pausa falharia com 23514.
ALTER TABLE driver_presence_periods DROP CONSTRAINT IF EXISTS driver_presence_periods_end_reason_valid;
ALTER TABLE driver_presence_periods ADD CONSTRAINT driver_presence_periods_end_reason_valid CHECK (
    end_reason IS NULL OR end_reason IN ('driver_offline', 'missed_offers', 'document_expired', 'suspended', 'under_review', 'cancel_limit'));

-- Conta os cancelamentos do motorista no dia.
CREATE INDEX IF NOT EXISTS trip_events_driver_cancel_idx
    ON trip_events (actor_id, created_at) WHERE actor_type = 'driver' AND to_status IN ('searching_driver', 'cancelled');

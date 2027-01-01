-- 0065: foto do motorista para o passageiro e selfie de conferência (pedido do dono, 01/01/2027;
-- contrato em docs/contrato-foto-motorista.md).
--
-- A foto continua sendo o documento `profile_photo` (0024): nada muda na aprovação. Entram:
-- 1) driver_identity_checks: um pedido de selfie por vez, enviado pelo motorista e comparado por uma pessoa da equipe.
-- 2) driver_settings.selfie_check_interval_days: de quantos em quantos dias pedir (0 = nunca de rotina). Dado do operador.
-- 3) trip_safety_alerts.kind: 'driver_mismatch' é o passageiro dizendo que não é o motorista da foto.
--
-- 4) 'selfie_required' entra nos motivos de o servidor tirar o motorista do ar.
--
-- Compatível com a API anterior: aplicar ANTES do Deploy. Reversão: docs/sql/rollback/0065_down.sql

ALTER TABLE driver_settings ADD COLUMN IF NOT EXISTS selfie_check_interval_days SMALLINT NOT NULL DEFAULT 7;
ALTER TABLE driver_settings DROP CONSTRAINT IF EXISTS driver_settings_selfie_interval_range;
ALTER TABLE driver_settings ADD CONSTRAINT driver_settings_selfie_interval_range CHECK (selfie_check_interval_days BETWEEN 0 AND 365);
COMMENT ON COLUMN driver_settings.selfie_check_interval_days IS 'De quantos em quantos dias o app pede uma selfie antes de ficar online. 0 desliga a de rotina; aviso de passageiro sempre pede.';

ALTER TABLE trip_safety_alerts ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'sos';
ALTER TABLE trip_safety_alerts DROP CONSTRAINT IF EXISTS trip_safety_alerts_kind_valid;
ALTER TABLE trip_safety_alerts ADD CONSTRAINT trip_safety_alerts_kind_valid CHECK (
    kind = 'sos' OR (kind = 'driver_mismatch' AND raised_by_role = 'passenger'));

-- Motivo novo de sair do ar: falta a selfie. O gatilho da 0061 copia o motivo para o período.
ALTER TABLE driver_online_state DROP CONSTRAINT IF EXISTS driver_online_state_offline_reason_valid;
ALTER TABLE driver_online_state ADD CONSTRAINT driver_online_state_offline_reason_valid CHECK (
    offline_reason IS NULL OR offline_reason IN ('missed_offers', 'document_expired', 'suspended', 'under_review', 'cancel_limit', 'selfie_required'));
ALTER TABLE driver_presence_periods DROP CONSTRAINT IF EXISTS driver_presence_periods_end_reason_valid;
ALTER TABLE driver_presence_periods ADD CONSTRAINT driver_presence_periods_end_reason_valid CHECK (
    end_reason IS NULL OR end_reason IN ('driver_offline', 'missed_offers', 'document_expired', 'suspended', 'under_review', 'cancel_limit', 'selfie_required'));

CREATE TABLE IF NOT EXISTS driver_identity_checks (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    driver_id    UUID        NOT NULL REFERENCES drivers (account_id),
    reason       TEXT        NOT NULL,
    status       TEXT        NOT NULL DEFAULT 'requested',
    -- Corrida do aviso (só 'passenger_report').
    trip_id      UUID        NULL REFERENCES trips (id),
    -- O envio mais recente. Uma URL nova troca estes campos enquanto o pedido está aberto.
    storage_key  TEXT        NULL,
    size_bytes   INTEGER     NULL,
    sha256       TEXT        NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    submitted_at TIMESTAMPTZ NULL,
    decided_at   TIMESTAMPTZ NULL,
    decided_by   UUID        NULL REFERENCES admin_users (id),
    CONSTRAINT driver_identity_checks_reason_valid CHECK (reason IN ('periodic', 'passenger_report')),
    CONSTRAINT driver_identity_checks_status_valid CHECK (status IN ('requested', 'submitted', 'match', 'unclear', 'different_person', 'withdrawn')),
    CONSTRAINT driver_identity_checks_file_together CHECK (
        (storage_key IS NULL) = (size_bytes IS NULL) AND (storage_key IS NULL) = (sha256 IS NULL)),
    CONSTRAINT driver_identity_checks_storage_key_owner CHECK (
        storage_key IS NULL OR (storage_key ~ ('^driver-docs/' || driver_id::text || '/selfie-[0-9a-f-]{36}\.jpg$'))),
    CONSTRAINT driver_identity_checks_size_range CHECK (size_bytes IS NULL OR size_bytes BETWEEN 1 AND 2097152),
    CONSTRAINT driver_identity_checks_sha256_format CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT driver_identity_checks_submitted_complete CHECK (
        status IN ('requested', 'withdrawn') OR submitted_at IS NOT NULL),
    -- Decidida, o arquivo é apagado e a chave vira nula.
    CONSTRAINT driver_identity_checks_submitted_has_file CHECK (status <> 'submitted' OR storage_key IS NOT NULL),
    CONSTRAINT driver_identity_checks_decided_complete CHECK (
        (status IN ('match', 'unclear', 'different_person')) = (decided_at IS NOT NULL AND decided_by IS NOT NULL))
);
COMMENT ON TABLE driver_identity_checks IS 'Selfie de conferência: pedida ao ficar online ou por aviso do passageiro, comparada com a foto aprovada por uma pessoa da equipe.';

-- Um pedido aberto por motorista: pedir de novo enquanto ele não respondeu é o mesmo pedido.
CREATE UNIQUE INDEX IF NOT EXISTS driver_identity_checks_one_open_key ON driver_identity_checks (driver_id) WHERE status = 'requested';
CREATE INDEX IF NOT EXISTS driver_identity_checks_queue_idx ON driver_identity_checks (submitted_at, id) WHERE status = 'submitted';
CREATE INDEX IF NOT EXISTS driver_identity_checks_driver_idx ON driver_identity_checks (driver_id, submitted_at DESC);

-- Conta excluída: a selfie sai de uso junto com os documentos (0024); a API apaga o arquivo na limpeza diária.
CREATE OR REPLACE FUNCTION driver_identity_checks_withdraw() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    UPDATE driver_identity_checks SET status = 'withdrawn', decided_at = NULL, decided_by = NULL
     WHERE driver_id = NEW.account_id AND status <> 'withdrawn';
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION driver_identity_checks_withdraw() FROM PUBLIC;
DROP TRIGGER IF EXISTS drivers_withdraw_identity_checks ON drivers;
CREATE TRIGGER drivers_withdraw_identity_checks AFTER UPDATE OF status ON drivers
    FOR EACH ROW WHEN (NEW.status = 'deleted' AND OLD.status IS DISTINCT FROM 'deleted')
    EXECUTE FUNCTION driver_identity_checks_withdraw();

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RETURN;
    END IF;
    BEGIN
        REVOKE DELETE, TRUNCATE ON driver_identity_checks FROM vuumbora_api;
        GRANT SELECT, INSERT, UPDATE ON driver_identity_checks TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0065] sem permissão para ajustar grants; rode com a credencial dona.';
    END;
END;
$$;

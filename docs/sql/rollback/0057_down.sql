-- Reverte 0057. Rodar com a credencial DONA do banco.
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        REVOKE UPDATE (risk_case_id) ON privacy_requests FROM vuumbora_api;
    END IF;
END;
$$;

ALTER TABLE privacy_request_events
    DROP CONSTRAINT privacy_request_events_kind_valid;
ALTER TABLE privacy_request_events
    ADD CONSTRAINT privacy_request_events_kind_valid CHECK (kind IN (
        'created', 'subject_linked', 'identity_code_sent', 'identity_verified', 'identity_failed',
        'assigned', 'note_added', 'status_changed', 'export_sent', 'corrected', 'deletion_executed',
        'closed', 'withdrawn')) NOT VALID;
-- A trilha é append-only: se algum pedido JÁ foi ligado a um caso, o evento 'risk_case_linked' fica (é
-- histórico, não se apaga). NOT VALID recusa evento novo desse tipo sem travar o rollback por causa dos
-- antigos; sem nenhum deles, valida e o schema volta idêntico ao da 0056.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM privacy_request_events WHERE kind = 'risk_case_linked') THEN
        ALTER TABLE privacy_request_events VALIDATE CONSTRAINT privacy_request_events_kind_valid;
    END IF;
END;
$$;

-- DROP COLUMN já leva consigo, sem precisar de CASCADE: o índice parcial (só referencia esta coluna) e a
-- CHECK privacy_requests_risk_case_type_valid (idem) — nenhum dos dois é referenciado por outro objeto.
ALTER TABLE privacy_requests DROP COLUMN risk_case_id;

DELETE FROM schema_migrations WHERE id = '0057_privacy_request_risk_case_link.sql';

COMMIT;

-- Fase L7 da fila LGPD (docs/arquitetura-antifraude-e-fila-lgpd.md §B2 linha 275, §A3, decisão AF-D1 linha
-- 522): o pedido de revisão de decisão automatizada (`type = 'automated_review'`, art. 20 da LGPD) passa a
-- poder apontar para o CASO do antifraude que originou a contenção — o vínculo que a 0050 ADIOU de
-- propósito ("`risk_cases` só nasce na A1 do antifraude, e esta migração não cria uma FK para tabela que
-- não existe"). `risk_cases` já existe desde a 0051; esta migração só acrescenta a coluna que faltava.
--
-- `ON DELETE SET NULL`: MESMO padrão de `privacy_requests.subject_account_id` (0050) e
-- `risk_signals.case_id` (0051) para vínculo opcional a um sujeito/caso — nenhuma das duas tabelas tem
-- DELETE real hoje (`risk_cases` não tem DELETE concedido a `vuumbora_api`; contas são anonimizadas, nunca
-- apagadas), então isto é defensivo: se um dia uma delas ganhar DELETE, o pedido LGPD não quebra, só perde
-- a referência (ele é o próprio registro de que a LGPD foi exercida — nunca pode sumir por causa disso).
--
-- CHECK `privacy_requests_risk_case_type_valid`: o vínculo só faz sentido para `automated_review` (é
-- EXATAMENTE o pedido que o art. 20 cobre) — qualquer outro tipo com `risk_case_id` preenchido é dado
-- inconsistente que o banco recusa, não só o serviço.
--
-- Zero downtime: `ADD COLUMN ... NULL` (sem reescrita, sem DEFAULT), `ADD CONSTRAINT` novo (satisfeito por
-- toda linha existente, que tem `risk_case_id IS NULL`), índice parcial.
--
-- Reversão: docs/sql/rollback/0057_down.sql

ALTER TABLE privacy_requests
    ADD COLUMN IF NOT EXISTS risk_case_id UUID NULL REFERENCES risk_cases (id) ON DELETE SET NULL;

ALTER TABLE privacy_requests
    ADD CONSTRAINT privacy_requests_risk_case_type_valid CHECK (risk_case_id IS NULL OR type = 'automated_review');

COMMENT ON COLUMN privacy_requests.risk_case_id IS
    'Art. 20 (L7): caso do antifraude que originou a contenção/decisão automatizada sob revisão. Só para type=automated_review (CHECK). Ligar aqui SOBE risk_cases.priority para high, na mesma transação (privacy-request-service.ts#linkRiskCase) — nunca volta sozinho (mesma régua de risk-sweep-service.ts: prioridade só escalona, nunca desce por conta própria).';

CREATE INDEX IF NOT EXISTS privacy_requests_risk_case_idx ON privacy_requests (risk_case_id) WHERE risk_case_id IS NOT NULL;

-- `privacy_request_events`: a trilha ganha um `kind` novo para este vínculo — 'subject_linked' é o
-- sujeito do PEDIDO (conta/candidatura/inscrição, §B6), nunca o caso do antifraude; reaproveitar o mesmo
-- kind confundiria as duas trilhas na leitura humana (§B4).
ALTER TABLE privacy_request_events
    DROP CONSTRAINT privacy_request_events_kind_valid;
ALTER TABLE privacy_request_events
    ADD CONSTRAINT privacy_request_events_kind_valid CHECK (kind IN (
        'created', 'subject_linked', 'identity_code_sent', 'identity_verified', 'identity_failed',
        'assigned', 'note_added', 'status_changed', 'export_sent', 'corrected', 'deletion_executed',
        'closed', 'withdrawn', 'risk_case_linked'));

-- ======================================================================
-- Privilégios do papel de runtime (camada 2). A 0050 já revogou UPDATE de tabela inteira em
-- `privacy_requests` e concedeu só por coluna — a coluna NOVA nasce sem nenhum privilégio de UPDATE para
-- `vuumbora_api` até este GRANT (ADD COLUMN não herda o GRANT por coluna já dado a outras colunas).
-- ======================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0057] o papel vuumbora_api não existe; vínculo caso de risco segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        GRANT UPDATE (risk_case_id) ON privacy_requests TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0057] sem permissão para ajustar grants; vínculo caso de risco segue só com o operador.';
    END;
END;
$$;

-- Fecha a metade de SERVIDOR do A-BLOQ (`docs/itens-abertos.md`, bloco 8): "Bloquear passageiro" não tinha
-- rota nem coluna nenhuma — só suspender/reativar MOTORISTA existia (`drivers`, 0024/0025). O vocabulário
-- já estava reservado: `accounts_status_valid` (0010) já aceita 'blocked' desde o início, e o login
-- (`identity-service.ts`) já recusa qualquer conta com `status <> 'active'` — faltava só QUEM grava
-- 'blocked' e POR QUÊ.
--
-- ---------- O que muda aqui ----------
--
--   blocked_at / blocked_by / block_reason     a QUEM e POR QUÊ (mesmo desenho de drivers.suspended_*,
--                                               0024). `block_reason` é texto do admin sobre a CONDUTA do
--                                               passageiro — pessoal o bastante para ser escrubado na
--                                               exclusão de conta (abaixo), diferente de blocked_at/by
--                                               (ficam, são histórico operacional, não dado da pessoa).
--   unblocked_at / unblocked_by                a reversão tem autor, mesmo padão de drivers.reinstated_*.
--                                               Diferente do motorista, o passageiro NÃO tem "pendências
--                                               que bloqueiam a reativação" (não há documento a vencer) —
--                                               por isso não existe aqui um `approvalBlockers`-equivalente.
--
-- `delete_account()` (0022, estendida em 0024/0025 para o motorista) ganha uma linha: zera `block_reason`
-- (mas NÃO blocked_at/blocked_by/unblocked_at/unblocked_by — mesma regra de `drivers_deleted_scrubbed`: o
-- TEXTO livre é escrubado, o RASTRO de quem/quando fica). A base copiada aqui é a versão da 0025 (a MAIS
-- RECENTE antes desta migração) — nunca a da 0022: `migration-runner.test.ts` prova byte a byte que o
-- rollback devolve o schema exato de uma migração anterior, e copiar a 0022 por engano (sem a parte do
-- motorista que a 0025 acrescentou) já quebrou essa prova uma vez aqui.
--
-- A regra de quem pode bloquear, se exige step-up, se é reversível e o que acontece com uma corrida em
-- andamento no momento do bloqueio é DECISÃO DE SERVIÇO, não de schema — está no cabeçalho de
-- `services/passenger-moderation-service.ts` (mesmo split que `admin-driver-category-service.ts` já usa
-- para a migração 0047).
--
-- Reversão: docs/sql/rollback/0048_down.sql

ALTER TABLE accounts
    ADD COLUMN IF NOT EXISTS blocked_at    TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS blocked_by    UUID        NULL REFERENCES admin_users (id),
    ADD COLUMN IF NOT EXISTS block_reason  TEXT        NULL,
    ADD COLUMN IF NOT EXISTS unblocked_at  TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS unblocked_by  UUID        NULL REFERENCES admin_users (id);

-- NÃO existe aqui um `accounts_block_complete` nos moldes de `drivers_suspension_complete` (0024): o valor
-- 'blocked' é mais antigo que esta migração (reservado desde a 0010) e várias suítes já simulam `status =
-- 'blocked'` por SQL direto para testar OUTRAS coisas (login, reclaim, concorrência) sem preencher
-- blocked_at/by/reason — exigir os três juntos no CHECK quebrava exatamente essas suítes (medido: 6 testes
-- em 4 arquivos caíram com `accounts_block_complete` antes desta migração ir para o repositório). A
-- consistência "bloqueado pelo painel tem quem/quando/por quê" é garantida só pelo SERVIÇO
-- (`passenger-moderation-service.ts`, que sempre grava os três juntos), não pelo schema.
--
-- Mesmas cotas de `drivers_suspension_reason_len` (0024): motivo curto não é motivo, motivo gigante não
-- cabe numa linha de auditoria legível.
ALTER TABLE accounts
    ADD CONSTRAINT accounts_block_reason_len CHECK (
        block_reason IS NULL OR length(btrim(block_reason)) BETWEEN 10 AND 500);

-- Desbloqueio tem os dois (autor + quando) ou nenhum; só existe depois de um bloqueio (>= blocked_at), e só
-- quando a conta voltou para 'active'.
ALTER TABLE accounts
    ADD CONSTRAINT accounts_unblock_consistent CHECK (
        num_nulls(unblocked_at, unblocked_by) IN (0, 2)
        AND (unblocked_at IS NULL OR (status = 'active' AND blocked_at IS NOT NULL AND unblocked_at >= blocked_at)));

-- Conta excluída: o motivo (texto livre, pode citar nome/fato de terceiro) sai; quem/quando bloqueou ou
-- desbloqueou fica (mesma régua de `drivers_deleted_scrubbed`, que mantém suspended_at/by e escruba só o
-- texto de `suspension_reason`).
ALTER TABLE accounts
    ADD CONSTRAINT accounts_block_reason_scrubbed_on_delete CHECK (
        status <> 'deleted' OR block_reason IS NULL);

CREATE OR REPLACE FUNCTION delete_account(
    p_account_id           UUID,
    p_scrub_password_hash  TEXT
) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_status TEXT;
BEGIN
    SELECT a.status INTO v_status FROM accounts a WHERE a.id = p_account_id FOR UPDATE;

    IF v_status IS NULL THEN
        RETURN 'not_found';
    END IF;
    IF v_status = 'deleted' THEN
        RETURN 'already_deleted';
    END IF;

    UPDATE accounts AS a
       SET email        = 'excluida-' || p_account_id || '@excluida.vuumbora.invalid',
           full_name    = 'Conta excluída',
           phone        = NULL,
           birth_date   = NULL,
           status       = 'deleted',
           deleted_at   = now(),
           block_reason = NULL
     WHERE a.id = p_account_id;

    UPDATE account_credentials AS c
       SET password_hash = p_scrub_password_hash
     WHERE c.account_id = p_account_id;

    UPDATE devices AS d
       SET device_label = NULL,
           revoked_at   = COALESCE(d.revoked_at, now())
     WHERE d.account_id = p_account_id;

    UPDATE refresh_token_families AS f
       SET revoked_at = now(), revoke_reason = 'account_deleted'
     WHERE f.account_id = p_account_id AND f.revoked_at IS NULL;

    UPDATE account_email_codes AS c
       SET closed_at = now(), close_reason = 'account_deleted'
     WHERE c.account_id = p_account_id AND c.closed_at IS NULL;

    -- 0024/0025: motorista (nenhuma linha para conta de passageiro).
    UPDATE driver_documents AS doc
       SET status = 'withdrawn', review_note = NULL
     WHERE doc.driver_id = p_account_id AND (doc.status <> 'withdrawn' OR doc.review_note IS NOT NULL);

    UPDATE vehicles AS v
       SET status = 'inactive'
     WHERE v.driver_id = p_account_id AND v.status = 'active';

    UPDATE drivers AS dr
       SET status = 'deleted',
           cpf = NULL, cnh_number = NULL, cnh_category = NULL, cnh_expires_on = NULL,
           address_postal_code = NULL, address_street = NULL, address_number = NULL, address_complement = NULL,
           address_neighborhood = NULL, address_city = NULL, address_state = NULL,
           suspended_at = NULL, suspended_by = NULL, suspension_reason = NULL,
           reinstated_at = NULL, reinstated_by = NULL
     WHERE dr.account_id = p_account_id AND dr.status <> 'deleted';

    RETURN 'ok';
END;
$$;

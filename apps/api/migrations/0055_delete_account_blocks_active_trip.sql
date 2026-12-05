-- Fase L4 da fila LGPD (docs/arquitetura-antifraude-e-fila-lgpd.md §B6/§B9, LG1-LG3): a exclusão de conta
-- (`delete_account()`, 0022, estendida em 0024/0025/0048) passa a RECUSAR enquanto o titular tem corrida
-- NÃO TERMINAL em voo — hoje ela anonimizava a conta embaixo de uma corrida ativa (passageiro ou motorista
-- sem saber mais quem é o outro lado, PIN perdido, cobrança no vazio). A regra é a mesma nas DUAS portas
-- (app, `POST /v1/auth/delete-account`, e painel, `fulfil/deletion`): ambas chamam esta função — não há
-- lugar nenhum onde reimplementar o critério.
--
-- Terminal é o MESMO conjunto de I3/I4 (migração 0027, `trips_one_active_per_driver` /
-- `trips_one_active_per_passenger`): 'completed', 'cancelled', 'failed'. Qualquer outro status
-- ('requested' .. 'in_progress') é "em voo". A verificação olha os DOIS papéis que uma conta pode ter numa
-- corrida — `passenger_id` (sempre) e `driver_id` (só se a conta for motorista) — porque `delete_account()`
-- é a MESMA função para os dois tipos de conta (0024 já estendeu o corpo para o motorista).
--
-- Onde entra: depois do `FOR UPDATE` (a trava de concorrência já pega a linha) e antes de qualquer UPDATE —
-- `RETURN 'active_trip'` não toca em nada, a conta continua 100% intacta (LG2). Os retornos existentes
-- (`not_found`, `already_deleted`, `ok`) continuam exatamente como eram.
--
-- A base copiada é a versão VIGENTE (0048, a mais recente que faz `CREATE OR REPLACE` desta função) — nunca
-- a 0022 nem a 0025 (lição já registrada na própria 0048: copiar uma versão velha some com o que as
-- migrações do meio acrescentaram e quebra `migration-runner.test.ts`, que compara o schema pós-rollback
-- byte a byte).
--
-- NÃO entra aqui a escrubagem de `risk_cases.resolution_note` (fase A1 do antifraude, docs/arquitetura-
-- antifraude-e-fila-lgpd.md §5 "nunca em paralelo" sobre as duas fatias que tocam esta mesma função):
-- quem fizer A1 depois copia ESTA versão (0055), não a 0048.
--
-- Reversão: docs/sql/rollback/0055_down.sql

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

    -- L4: corrida NÃO TERMINAL do titular, como passageiro OU como motorista, recusa a exclusão sem
    -- alterar nada (LG2). Mesmo conjunto terminal de I3/I4 (0027).
    IF EXISTS (
        SELECT 1 FROM trips t
         WHERE (t.passenger_id = p_account_id OR t.driver_id = p_account_id)
           AND t.status NOT IN ('completed', 'cancelled', 'failed')
    ) THEN
        RETURN 'active_trip';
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

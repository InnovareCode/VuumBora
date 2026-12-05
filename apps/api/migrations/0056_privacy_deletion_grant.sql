-- Fase L4 da fila LGPD (docs/arquitetura-antifraude-e-fila-lgpd.md §B2/§B9, JU-13): a eliminação de
-- candidatura de motorista e de inscrição na lista de espera passa a poder ser EXECUTADA pelo painel
-- (`POST /v1/admin/privacy/requests/:id/fulfil/deletion`), não só pelos scripts de operador
-- (`scripts/delete-driver-application.mjs`, `scripts/delete-waitlist.mjs`, migração 0017) — a mesma lógica
-- (apagar a linha inteira), trazida para o serviço, atrás de quatro controles que o script de terminal não
-- tem: papel `dono`, step-up (senha + TOTP), `Idempotency-Key` e as DUAS trilhas (`privacy_request_events`
-- + `admin_audit_log`, `privacy_request.deletion_executed`).
--
-- A 0017 revogou DELETE destas duas tabelas de `vuumbora_api` de propósito ("exportar/apagar é com o
-- operador (LGPD)") porque, até aqui, a API não tinha NENHUM caminho controlado para apagar um pedido do
-- titular — qualquer SQL injection ou credencial vazada que conseguisse DELETE apagaria candidatura/
-- inscrição sem rastro. Esta migração concede de volta, mas SÓ nestas duas tabelas e SÓ porque agora existe
-- um caminho: a exclusão de CONTA nunca precisou deste grant (é `delete_account()`, SECURITY INVOKER mas
-- chamada sob a credencial de quem já tinha UPDATE em `accounts`) — candidatura e lista de espera não têm
-- função equivalente, por isso o DELETE raso.
--
-- `driver_applications`: continua existindo a amarra de integridade com `drivers.application_id`
-- (NOT NULL REFERENCES, SEM ON DELETE, migração 0024) — apagar uma candidatura já vinculada a um motorista
-- falha com 23503 (o serviço confere ANTES e devolve 409 `driver_already_linked`; quem precisa saída é a
-- CONTA, pelo `delete_account()`, não a candidatura que a originou). `waitlist_signups` não tem essa amarra.
--
-- Nenhuma tabela nova, nenhum downtime. Acrescentar a `test/runtime-role.test.ts` (a lição registrada na
-- própria 0053/0051: GRANT novo exige rodar a suíte inteira, não só grepar por `42501`).
--
-- Reversão: docs/sql/rollback/0056_down.sql

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0056] o papel vuumbora_api não existe; nada a conceder.';
        RETURN;
    END IF;

    BEGIN
        GRANT DELETE ON driver_applications TO vuumbora_api;
        GRANT DELETE ON waitlist_signups TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0056] sem permissão para ajustar grants (a credencial não é dona das tabelas); DELETE NÃO concedido.';
    END;
END;
$$;

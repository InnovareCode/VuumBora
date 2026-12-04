-- Fase L2 da fila LGPD (docs/arquitetura-antifraude-e-fila-lgpd.md §B5/§B7/§B8, LG4/LG5): o pacote de
-- dados do titular (acesso/portabilidade) passa a ser entregue por um link de USO ÚNICO. A tabela que
-- guarda o token (`privacy_export_tokens`) e os privilégios do papel restrito já nasceram prontos na 0050
-- (L0) — esta migração só acrescenta o EVENTO novo que a leitura pública grava na trilha de acesso.
--
-- `privacy_request_events.kind` já tinha `'export_sent'` desde a 0050 (o lado ADMIN, que manda o link).
-- O que faltava era o lado PÚBLICO: `GET /v1/privacy/exports/:token` (serviço `privacy-export-service.ts`)
-- grava em `access_log`, nunca em `privacy_request_events` nem em `admin_audit_log` (quem clica no link
-- não é admin, e o evento acontece fora de qualquer sessão) — mesmo padrão de `driver_application_linked`
-- (0024): ação de quem não é admin vai para `access_log`.
--
-- Reversão: docs/sql/rollback/0054_down.sql

ALTER TABLE access_log DROP CONSTRAINT IF EXISTS access_log_event_valid;
ALTER TABLE access_log ADD CONSTRAINT access_log_event_valid CHECK (event IN (
    'login_success', 'login_failure', 'login_blocked', 'token_refresh',
    'token_reuse_detected', 'logout', 'logout_all', 'password_changed',
    'register', 'email_code_sent', 'email_verified', 'password_reset_requested', 'password_reset_completed',
    'account_deleted', 'driver_application_linked', 'privacy_export_downloaded'
));

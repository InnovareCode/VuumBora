-- Aperta o CHECK de `dispatch_settings.quote_ttl_seconds` de 60-900s para 60-300s (achado do Órion,
-- 03/12/2026, revisão de 438c852). A 0039 abriu a faixa até 900s, mas `fare_quotes` (0026,
-- `fare_quotes_ttl`) exige `expires_at <= created_at + interval '305 seconds'` — um admin salvando
-- qualquer valor entre 301 e 900 por esta coluna não dava erro nenhum ao SALVAR, e só explodia depois,
-- com 500, no primeiro `POST /v1/quotes` da cidade (apagão de cotação). A rota admin
-- (`domain/admin-operations-settings.ts::quoteTtlSeconds`) já restringe a 60-300 como defesa — isto
-- fecha a MESMA faixa no banco, que é a rede de segurança se algo escrever direto (migração futura que
-- relaxe a validação da rota, acesso direto ao banco, etc.).
--
-- Conferido ANTES desta migração (nenhuma linha violaria o novo limite): produção/dev tem uma única
-- cidade semeada (`natal`), com `quote_ttl_seconds = 300` (o DEFAULT da 0039) — dentro da faixa nova.
-- Ainda assim, `ALTER TABLE ... ADD CONSTRAINT` abaixo valida TODAS as linhas existentes por conta
-- própria e falha com 23514 se alguma violar — não depende só desta conferência manual.
--
-- Reversão: docs/sql/rollback/0046_down.sql.

BEGIN;

ALTER TABLE dispatch_settings
    DROP CONSTRAINT IF EXISTS dispatch_settings_quote_ttl_seconds_range;

ALTER TABLE dispatch_settings
    ADD CONSTRAINT dispatch_settings_quote_ttl_seconds_range CHECK (quote_ttl_seconds BETWEEN 60 AND 300);

COMMENT ON COLUMN dispatch_settings.quote_ttl_seconds IS
    'G1/G9 (cotação): validade da cotação de preço (antes: QUOTE_TTL_SECONDS). Faixa 60-300s desde a 0046 — alinhada ao limite de `fare_quotes_ttl` (0026, <=305s); 60-900 (0039) permitia um valor que quebrava toda cotação da cidade com 500.';

COMMIT;

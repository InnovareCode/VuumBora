-- Reverte 0046. Rodar com a credencial DONA do banco.
--
-- Volta o CHECK de `quote_ttl_seconds` para 60-900s (a faixa da 0039). ATENÇÃO: isto reabre a janela em
-- que um valor entre 301 e 900 salva sem erro e só quebra depois, com 500, no primeiro `POST /v1/quotes`
-- da cidade (incompatível com `fare_quotes_ttl` da 0026, <=305s) — só reverter junto com a validação da
-- rota admin voltando a aceitar >300 também, nunca os dois descasados.
BEGIN;

ALTER TABLE dispatch_settings
    DROP CONSTRAINT IF EXISTS dispatch_settings_quote_ttl_seconds_range;

ALTER TABLE dispatch_settings
    ADD CONSTRAINT dispatch_settings_quote_ttl_seconds_range CHECK (quote_ttl_seconds BETWEEN 60 AND 900);

COMMENT ON COLUMN dispatch_settings.quote_ttl_seconds IS 'G1/G9 (cotação): validade da cotação de preço (antes: QUOTE_TTL_SECONDS).';

DELETE FROM schema_migrations WHERE id = '0046_tighten_quote_ttl_seconds_range.sql';

COMMIT;

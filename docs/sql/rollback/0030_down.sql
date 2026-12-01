-- Reverte 0030. Rodar com a credencial DONA do banco.
--
-- Devolve `purge_fare_quotes()` e `fare_quotes_purge_deleted_account()` à forma de 0026 (sem a exclusão
-- de cotações referenciadas por `trips`). ATENÇÃO: isso reabre o bug corrigido pela 0030 — a purga de 30
-- dias e a exclusão de conta voltam a tentar apagar cotação referenciada por corrida e a quebrar na FK
-- `trips_fare_quote_id_fkey` (23503). Só descer isto se for descer a 0027 (trips) imediatamente depois
-- (ordem inversa de aplicação) ou se for mesmo para voltar ao estado pré-0030 de propósito.
BEGIN;

CREATE OR REPLACE FUNCTION purge_fare_quotes(p_batch_size INTEGER DEFAULT 5000) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 50000 THEN
        RAISE EXCEPTION 'purge_fare_quotes: lote entre 1 e 50000'
            USING ERRCODE = '22023';
    END IF;
    DELETE FROM fare_quotes q
     WHERE q.id IN (SELECT x.id FROM fare_quotes x
                     WHERE x.created_at < now() - interval '30 days'
                     ORDER BY x.created_at
                     LIMIT p_batch_size);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION fare_quotes_purge_deleted_account() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    DELETE FROM fare_quotes q WHERE q.account_id = NEW.id;
    RETURN NULL;
END;
$$;

DELETE FROM schema_migrations WHERE id = '0030_fix_fare_quote_purge_trip_fk.sql';

COMMIT;

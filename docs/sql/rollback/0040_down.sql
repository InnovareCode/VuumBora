-- Reverte 0040. Rodar com a credencial DONA do banco.
--
-- Remove o direito de escrita do papel de runtime em ride_categories (volta à regra da 0026, "só o
-- operador escreve"), o gatilho de NOTIFY, a liberação jurídica (D-08/D-09) e as colunas dela. Volta a
-- função `ride_categories_guard` à forma ORIGINAL da 0026 (sem liberação jurídica) — ATENÇÃO: depois
-- disto, NENHUMA checagem de D-08/D-09 sobra no banco (nem privilégio, nem gatilho); se a 0040 não for
-- reaplicada, ligar motorista_mulher/pet/entrega volta a depender só de alguém lembrar manualmente.
BEGIN;

REVOKE UPDATE (name, description, is_enabled, sort_order, legal_cleared_at, legal_cleared_by)
    ON ride_categories FROM vuumbora_api;

DROP TRIGGER IF EXISTS ride_categories_notify_changed ON ride_categories;
DROP FUNCTION IF EXISTS ride_categories_notify_changed();

-- Restaura a função ride_categories_guard à forma EXATA da 0026 (sem liberação jurídica).
CREATE OR REPLACE FUNCTION ride_categories_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.slug IS DISTINCT FROM OLD.slug THEN
            RAISE EXCEPTION 'ride_categories: o slug é imutável (crie outra categoria)'
                USING ERRCODE = '42501';
        END IF;
        NEW.created_at := OLD.created_at;
    ELSE
        NEW.created_at := now();
    END IF;
    IF NEW.is_enabled AND (TG_OP = 'INSERT' OR NOT OLD.is_enabled) THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('fare_rule_versions', 0));
        IF EXISTS (SELECT 1
                     FROM (SELECT DISTINCT ON (x.city_code) x.id
                             FROM fare_rule_versions x
                            WHERE x.valid_from IS NOT NULL
                            ORDER BY x.city_code, x.valid_from DESC) cur
                    WHERE NOT EXISTS (SELECT 1 FROM fare_rule_rates r
                                       WHERE r.version_id = cur.id AND r.category_slug = NEW.slug)) THEN
            RAISE EXCEPTION 'ride_categories: publique antes uma tarifa com valor para "%"', NEW.slug
                USING ERRCODE = '23514', TABLE = 'ride_categories', CONSTRAINT = 'ride_categories_enabled_has_fare';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

ALTER TABLE ride_categories
    DROP CONSTRAINT IF EXISTS ride_categories_legal_clearance_consistency;

ALTER TABLE ride_categories
    DROP COLUMN IF EXISTS legal_clearance_required,
    DROP COLUMN IF EXISTS legal_cleared_at,
    DROP COLUMN IF EXISTS legal_cleared_by;

COMMENT ON TABLE ride_categories IS 'Categorias de corrida (decisão 13). Só as ligadas aparecem e cotam; ligar exige valor na tarifa vigente.';

DELETE FROM schema_migrations WHERE id = '0040_ride_categories_admin_editable.sql';

COMMIT;

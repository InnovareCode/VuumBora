-- Painel admin ganha direito de ESCREVER texto/ordem/liga-desliga em ride_categories (arquitetura de
-- configuração editável, `docs/arquitetura-configuracao-painel.md` §2.2, F1). Decisão do dono, 03/12/2026:
-- GRANT por COLUNA (nunca a tabela inteira), e `is_enabled` ENTRA — o dono quer ligar/desligar categoria
-- pelo painel, inclusive as do D-08/D-09 (motorista mulher, pet, entrega). Decisão revista no mesmo dia:
-- uma primeira versão desta migração tirava `is_enabled` do GRANT para não abrir mão da checagem jurídica;
-- o dono decidiu o contrário. Então a proteção de D-08/D-09 NÃO sai do banco — ela sai da camada de
-- PRIVILÉGIO (que bloqueava TODO liga/desliga, inclusive o legítimo) e vira uma TRAVA EXPLÍCITA por
-- categoria, que acumula com o gatilho de tarifa já existente (`ride_categories_enabled_has_fare`, 0026).
--
-- `legal_clearance_required` (seedado TRUE só para motorista_mulher/pet/entrega — as três do D-08/D-09;
-- `docs/decisoes-do-dono.md`) e `legal_cleared_at`/`legal_cleared_by`: liga só é aceito numa categoria
-- marcada se ela JÁ tiver liberação (`legal_cleared_at IS NOT NULL`). A liberação é concedida por UPDATE
-- (igual à publicação de `platform_fee_versions`), mas SÓ o `dono` com acesso ativo pode conceder — checado
-- no gatilho, não só na rota; e é DEFINITIVA (não se desfaz por UPDATE depois de concedida — mesmo espírito
-- de `platform_fee_versions`/`trips`). `legal_clearance_required` é estrutural: fica de fora do GRANT, só o
-- operador (migração) marca uma categoria nova como sujeita a parecer jurídico.
--
-- slug, kind, seats e carries_passenger continuam de fora do GRANT por outro motivo: mudam o SIGNIFICADO
-- da categoria no código (Entrega sem passageiro, modificador × nível de base) — categoria nova ou mudança
-- estrutural continua sendo migração, nunca UPDATE da API.
--
-- `pg_notify('settings_changed', 'categories')`: mesmo padrão de canal da 0032/0039.
--
-- Reversão: docs/sql/rollback/0040_down.sql.

ALTER TABLE ride_categories
    ADD COLUMN IF NOT EXISTS legal_clearance_required BOOLEAN     NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS legal_cleared_at          TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS legal_cleared_by          UUID        NULL REFERENCES admin_users (id);

ALTER TABLE ride_categories
    ADD CONSTRAINT ride_categories_legal_clearance_consistency CHECK (
        (legal_cleared_at IS NULL) = (legal_cleared_by IS NULL));

COMMENT ON COLUMN ride_categories.legal_clearance_required IS
    'D-08/D-09: categoria que só pode ser ligada depois de parecer jurídico (motorista_mulher, pet, entrega). Estrutural — só o operador marca (migração), fora do GRANT.';
COMMENT ON COLUMN ride_categories.legal_cleared_at IS
    'Quando a liberação jurídica foi concedida. NULL = pendente. Definitiva: não muda depois de preenchida (ride_categories_guard).';
COMMENT ON COLUMN ride_categories.legal_cleared_by IS
    'Admin que concedeu (sempre dono ativo, checado no gatilho — igual a platform_fee_versions.created_by).';

-- As três categorias do D-08/D-09 nascem SUJEITAS a parecer jurídico. Nenhuma está ligada hoje (0026), então
-- não há liga retroativo a revalidar.
UPDATE ride_categories SET legal_clearance_required = TRUE
 WHERE slug IN ('motorista_mulher', 'pet', 'entrega') AND NOT legal_clearance_required;

-- Estende o gatilho da 0026 (CREATE OR REPLACE, mesma técnica da 0037 em anonymize_old_trip_addresses()):
-- acrescenta a liberação jurídica (definitiva, só dono) e a trava de liga por categoria marcada. O resto
-- do corpo (slug imutável, created_at, a exigência de tarifa para ligar) é o MESMO da 0026, inalterado.
CREATE OR REPLACE FUNCTION ride_categories_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_role           TEXT;
    v_deact          TIMESTAMPTZ;
    v_old_cleared_at TIMESTAMPTZ;
    v_old_cleared_by UUID;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.slug IS DISTINCT FROM OLD.slug THEN
            RAISE EXCEPTION 'ride_categories: o slug é imutável (crie outra categoria)'
                USING ERRCODE = '42501';
        END IF;
        NEW.created_at := OLD.created_at;
        v_old_cleared_at := OLD.legal_cleared_at;
        v_old_cleared_by := OLD.legal_cleared_by;
    ELSE
        NEW.created_at := now();
        v_old_cleared_at := NULL;
        v_old_cleared_by := NULL;
    END IF;

    -- Liberação jurídica (D-08/D-09): concedida só pelo dono, com acesso ativo; definitiva depois de concedida.
    IF NEW.legal_cleared_at IS DISTINCT FROM v_old_cleared_at OR NEW.legal_cleared_by IS DISTINCT FROM v_old_cleared_by THEN
        IF v_old_cleared_at IS NOT NULL THEN
            RAISE EXCEPTION 'ride_categories: liberação jurídica já concedida é definitiva'
                USING ERRCODE = '42501';
        END IF;
        IF NEW.legal_cleared_at IS NOT NULL THEN
            SELECT a.role, a.deactivated_at INTO v_role, v_deact FROM admin_users a WHERE a.id = NEW.legal_cleared_by;
            IF v_role IS DISTINCT FROM 'dono' OR v_deact IS NOT NULL THEN
                RAISE EXCEPTION 'ride_categories: só o dono, com acesso ativo, concede a liberação jurídica (D-08/D-09)'
                    USING ERRCODE = '42501', TABLE = 'ride_categories', CONSTRAINT = 'ride_categories_legal_cleared_by_role';
            END IF;
        END IF;
    END IF;

    IF NEW.is_enabled AND (TG_OP = 'INSERT' OR NOT OLD.is_enabled) THEN
        -- A trava JURÍDICA vem PRIMEIRO, de propósito. As duas regras abaixo compartilham o SQLSTATE
        -- 23514, e quem só confere o código não distingue uma da outra (foi exatamente assim que a
        -- prova de D-08/D-09 em scripts/conferir-papel-api.mjs ficou VAZIA: motorista_mulher não tem
        -- tarifa publicada, a checagem de tarifa disparava antes, e o script dava [OK] mesmo com a
        -- regra jurídica removida — provado por mutação pela Íris em 03/12/2026). Com a jurídica
        -- primeiro, a recusa de uma categoria travada por D-08/D-09 carrega SEMPRE o nome dela.
        -- Bônus: categoria legalmente travada não chega a tomar o advisory lock da tarifa.
        IF NEW.legal_clearance_required AND NEW.legal_cleared_at IS NULL THEN
            RAISE EXCEPTION 'ride_categories: liberação jurídica pendente para "%" (D-08/D-09)', NEW.slug
                USING ERRCODE = '23514', TABLE = 'ride_categories', CONSTRAINT = 'ride_categories_legal_clearance_cleared';
        END IF;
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

-- O trigger já existe (0026) e aponta para esta função por nome; CREATE OR REPLACE acima já bastou, mas
-- recriamos a ligação por clareza/idempotência (mesmo padrão do resto do arquivo).
DROP TRIGGER IF EXISTS ride_categories_guard ON ride_categories;
CREATE TRIGGER ride_categories_guard BEFORE INSERT OR UPDATE ON ride_categories
    FOR EACH ROW EXECUTE FUNCTION ride_categories_guard();

CREATE OR REPLACE FUNCTION ride_categories_notify_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('settings_changed', 'categories');
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS ride_categories_notify_changed ON ride_categories;
CREATE TRIGGER ride_categories_notify_changed AFTER UPDATE ON ride_categories
    FOR EACH ROW EXECUTE FUNCTION ride_categories_notify_changed();

COMMENT ON TABLE ride_categories IS
    'Categorias de corrida (decisão 13). Só as ligadas aparecem e cotam; ligar exige valor na tarifa vigente (0026) E, se legal_clearance_required, liberação jurídica concedida (0040, D-08/D-09). Desde 03/12/2026: nome/descrição/liga-desliga/ordem editáveis pelo painel (GRANT por coluna); slug/kind/seats/carries_passenger/legal_clearance_required continuam só do operador.';

-- Privilégios do papel de runtime (camada 2): GRANT POR COLUNA, nunca a tabela inteira. `is_enabled` ENTRA
-- (decisão do dono, 03/12/2026) porque o gatilho acima passa a travar D-08/D-09 por conta própria; a API
-- também escreve legal_cleared_at/legal_cleared_by (o gatilho decide QUEM pode, não o GRANT — mesmo desenho
-- de platform_fee_versions.created_by). legal_clearance_required e as colunas estruturais ficam de fora.
-- Categoria nova continua sendo migração (nem INSERT); nunca DELETE/TRUNCATE (já revogados pela 0026).
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0040] o papel vuumbora_api não existe; ride_categories segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        GRANT UPDATE (name, description, is_enabled, sort_order, legal_cleared_at, legal_cleared_by)
            ON ride_categories TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0040] sem permissão para ajustar grants; ride_categories segue só com o operador.';
    END;
END;
$$;

-- `GET /v1/driver/summary/today` precisa somar quanto tempo o motorista ficou online HOJE (fuso
-- America/Fortaleza, `domain/birth-date.ts#BUSINESS_TIME_ZONE`) -- hoje (antes desta migração) só existe
-- `driver_online_state.online`, um booleano SEM HISTÓRICO: fechar o app (ou o servidor reiniciar) perde
-- qualquer "desde quando" guardado só em memória/no cliente -- é a causa raiz do "tempo online zera ao
-- reabrir o app" que o dono reportou.
--
-- `driver_presence_periods` grava cada janela [started_at, ended_at] em que
-- `driver_online_state.online` esteve TRUE, por um gatilho ÚNICO sobre `driver_online_state` (AFTER INSERT
-- OR UPDATE) -- não precisei tocar nenhum dos pontos que já ligam/desligam o motorista
-- (`dispatch/availability-service.ts`, o contador de ofertas perdidas N20 em `dispatch/repository.ts`, o
-- `drivers_offline_on_exit` da 0028 para suspensão/exclusão): todos passam por um INSERT/UPDATE em
-- `driver_online_state`, e é só ali que o gatilho novo precisa olhar.
--   - online FALSE -> TRUE (ou INSERT já nascendo TRUE): abre um período novo.
--   - online TRUE -> FALSE: fecha o período aberto, com o MESMO motivo que `driver_online_state.offline_reason`
--     já carrega ('driver_offline' quando NULL -- o próprio motorista desligou; 'missed_offers'/
--     'document_expired'/'suspended' nos casos em que o sistema desligou por ele).
--
-- "Reinício do servidor" não precisa de código: o período aberto só existe nesta tabela DURÁVEL (ao
-- contrário de `driver_presence`, que é UNLOGGED de propósito, 0028) -- sobrevive ao processo cair e voltar.
--
-- "Presença vencida" (o app fechou ou perdeu rede sem mandar um offline explícito, mas
-- `driver_online_state.online` continua TRUE) não fecha período nenhum AQUI: é o serviço do resumo
-- (`trips/driver-summary-service.ts`) que decide, na LEITURA, que um período aberto cujo último ping de
-- posição (`driver_presence.fix_at`) está velho demais não conta como "online agora" para fins de
-- `onlineSince` -- sem mexer no estado persistido, que o despacho ainda usa para outra coisa (tirar o
-- motorista da fila de candidatos tem seu próprio teto de 30s, `dispatch/repository.ts#findCandidates`).
--
-- Reversão: docs/sql/rollback/0061_down.sql

CREATE TABLE IF NOT EXISTS driver_presence_periods (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    driver_id  UUID        NOT NULL REFERENCES drivers (account_id),
    started_at TIMESTAMPTZ NOT NULL,
    ended_at   TIMESTAMPTZ NULL,
    end_reason TEXT        NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT driver_presence_periods_ended_not_before_started CHECK (ended_at IS NULL OR ended_at >= started_at),
    -- Motivo só faz sentido num período JÁ fechado (mesmo espírito do CHECK simétrico de driver_online_state, 0028).
    CONSTRAINT driver_presence_periods_end_reason_only_closed CHECK (ended_at IS NOT NULL OR end_reason IS NULL),
    -- Mesmo vocabulário de driver_online_state.offline_reason (0028, alargado pela 0053 com 'under_review'
    -- do A3/antifraude) mais 'driver_offline' (único caso em que offline_reason fica NULL: o próprio
    -- motorista desligou).
    CONSTRAINT driver_presence_periods_end_reason_valid CHECK (
        end_reason IS NULL OR end_reason IN ('driver_offline', 'missed_offers', 'document_expired', 'suspended', 'under_review'))
);

COMMENT ON TABLE driver_presence_periods IS
    'Uma linha por janela em que driver_online_state.online esteve TRUE. ended_at NULL = ainda aberto. Só o gatilho driver_online_state_track_periods grava (SECURITY DEFINER) -- a API só lê.';

-- No máximo UM período aberto por motorista -- se o gatilho tiver um bug e tentar abrir dois sem fechar o
-- anterior, isto vira 23505 na hora, não um resumo errado descoberto semanas depois.
CREATE UNIQUE INDEX IF NOT EXISTS driver_presence_periods_open_idx
    ON driver_presence_periods (driver_id) WHERE ended_at IS NULL;

-- GET /v1/driver/summary/today varre por motorista + intervalo do dia.
CREATE INDEX IF NOT EXISTS driver_presence_periods_driver_started_idx
    ON driver_presence_periods (driver_id, started_at);

-- ======================================================================
-- Gatilho: abre/fecha o período sozinho, a partir de driver_online_state
-- ======================================================================
-- SECURITY DEFINER pelo mesmo motivo de drivers_offline_on_exit (0028): a API não precisa (e não deve) ter
-- INSERT/UPDATE em driver_presence_periods -- só leitura (GRANT ajustado abaixo). Dispara em QUALQUER
-- UPDATE/INSERT de driver_online_state, não importa a origem (voluntário, N20, drivers_offline_on_exit) --
-- todos escrevem na mesma tabela, então um gatilho só cobre todo mundo.
CREATE OR REPLACE FUNCTION driver_online_state_track_periods() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.online THEN
            INSERT INTO driver_presence_periods (driver_id, started_at) VALUES (NEW.driver_id, NEW.updated_at);
        END IF;
        RETURN NULL;
    END IF;

    -- UPDATE que não muda `online` (ex.: zera consecutive_missed_offers ao religar) não abre nem fecha nada.
    IF NOT OLD.online AND NEW.online THEN
        INSERT INTO driver_presence_periods (driver_id, started_at) VALUES (NEW.driver_id, NEW.updated_at);
    ELSIF OLD.online AND NOT NEW.online THEN
        UPDATE driver_presence_periods
           SET ended_at = NEW.updated_at, end_reason = COALESCE(NEW.offline_reason, 'driver_offline')
         WHERE driver_id = NEW.driver_id AND ended_at IS NULL;
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION driver_online_state_track_periods() FROM PUBLIC;

DROP TRIGGER IF EXISTS driver_online_state_track_periods ON driver_online_state;
CREATE TRIGGER driver_online_state_track_periods AFTER INSERT OR UPDATE ON driver_online_state
    FOR EACH ROW EXECUTE FUNCTION driver_online_state_track_periods();

-- ======================================================================
-- Exclusão de conta: os períodos somem junto (mesmo padrão de fare_quotes_purge_deleted_account, 0026)
-- ======================================================================
CREATE OR REPLACE FUNCTION driver_presence_periods_purge_deleted_account() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    DELETE FROM driver_presence_periods WHERE driver_id = NEW.id;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION driver_presence_periods_purge_deleted_account() FROM PUBLIC;

DROP TRIGGER IF EXISTS accounts_purge_driver_presence_periods ON accounts;
CREATE TRIGGER accounts_purge_driver_presence_periods AFTER UPDATE OF status ON accounts
    FOR EACH ROW WHEN (NEW.status = 'deleted' AND OLD.status IS DISTINCT FROM 'deleted')
    EXECUTE FUNCTION driver_presence_periods_purge_deleted_account();

-- ======================================================================
-- Privilégios do papel de runtime (camada 2): só leitura
-- ======================================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0061] o papel vuumbora_api não existe; só o gatilho protege os períodos.';
        RETURN;
    END IF;

    BEGIN
        -- Só o gatilho SECURITY DEFINER grava (abre/fecha); a API em runtime só lê, para o resumo do dia.
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON driver_presence_periods FROM vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0061] sem permissão para ajustar grants; só o gatilho protege os períodos.';
    END;
END;
$$;

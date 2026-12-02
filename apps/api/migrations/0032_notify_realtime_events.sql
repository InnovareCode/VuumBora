-- WebSocket de verdade (M5, fatia C6 de docs/plano-m5.md §4.2/§4.3). A C4 grava `trip_events` e o
-- gatilho `trips_guard` (0027) já incrementa `state_seq` em toda transição; esta migração é só o
-- `NOTIFY` que falta para um processo FORA da transação (a API, escutando por `jobs/event-bus.ts`)
-- saber que algo mudou — exatamente o texto do §2.1: "grava trip_events... e emite NOTIFY trip_event".
--
-- Three gatilhos novos, nenhuma tabela nova, nenhum GRANT novo (`pg_notify()` é EXECUTE-para-PUBLIC,
-- qualquer papel chama; o gatilho roda com o privilégio de quem fez o INSERT/UPDATE, SECURITY INVOKER
-- é o padrão de PL/pgSQL — não precisa de SECURITY DEFINER aqui):
--
--   trips_notify_event            AFTER INSERT OR UPDATE OF status ON trips
--                                  -> pg_notify('trip_event', <trip id>). Payload é só o ID: o ouvinte
--                                  relê `trips`/`trip_events` para o estado FINAL (nunca confia no
--                                  payload como fonte da verdade — ele só diz "este trip_id mudou").
--   trip_location_points_notify   AFTER INSERT ON trip_location_points
--                                  -> pg_notify('trip_location', <trip id>). Mesma ideia: o ouvinte
--                                  relê o ponto mais recente (o `UNIQUE (driver_id, at)` já impede
--                                  duplicata; o NOTIFY pode chegar mais de uma vez para o mesmo ponto
--                                  sob reconexão do listener — inofensivo, o ouvinte tira a corrente).
--   refresh_token_families_notify AFTER UPDATE OF revoked_at ON refresh_token_families
--                                  -> pg_notify('account_revoked', <account id>), SÓ na transição
--                                  NULL -> NOT NULL (logout, logout-all, reuso detectado, exclusão de
--                                  conta — todos passam por esta coluna, 0011/0022). Fecha os sockets
--                                  da conta na hora (§4.2); a reconferência de 60s no servidor (C6)
--                                  é a rede para qualquer caminho de revogação que não passe por aqui.
--
-- Canal em minúsculas+underscore: `jobs/event-bus.ts::assertValidChannelName` recusa qualquer outro
-- formato (defesa contra `LISTEN` de nome vindo de fora, mesmo não sendo o caso aqui).

CREATE OR REPLACE FUNCTION trips_notify_event() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('trip_event', NEW.id::text);
    RETURN NULL; -- gatilho AFTER: o valor de retorno é ignorado pelo Postgres
END;
$$;

DROP TRIGGER IF EXISTS trips_notify_event ON trips;
CREATE TRIGGER trips_notify_event AFTER INSERT OR UPDATE OF status ON trips
    FOR EACH ROW EXECUTE FUNCTION trips_notify_event();

CREATE OR REPLACE FUNCTION trip_location_points_notify() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('trip_location', NEW.trip_id::text);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trip_location_points_notify ON trip_location_points;
CREATE TRIGGER trip_location_points_notify AFTER INSERT ON trip_location_points
    FOR EACH ROW EXECUTE FUNCTION trip_location_points_notify();

CREATE OR REPLACE FUNCTION refresh_token_families_notify_revoked() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN
        PERFORM pg_notify('account_revoked', NEW.account_id::text);
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS refresh_token_families_notify_revoked ON refresh_token_families;
CREATE TRIGGER refresh_token_families_notify_revoked AFTER UPDATE OF revoked_at ON refresh_token_families
    FOR EACH ROW EXECUTE FUNCTION refresh_token_families_notify_revoked();

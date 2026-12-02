-- Corrige um bug real entre a 0028 e o despacho (M5, fatia C5): `driver_online_state_guard()` zera
-- `consecutive_missed_offers`/`offline_reason` sempre que `NEW.online` é verdadeiro — não só quando o
-- motorista está DE FATO voltando a ficar online. Qualquer `UPDATE` em `driver_online_state` enquanto o
-- motorista JÁ está online (ex.: `incrementMissedOffersAndMaybeForceOffline`, `dispatch/repository.ts`,
-- que só toca `consecutive_missed_offers`) dispara o MESMO gatilho `BEFORE UPDATE`, que vê `NEW.online =
-- TRUE` (herdado de `OLD`, nunca mudou) e sobrescreve o incremento de volta para 0 — N20 ("duas ofertas
-- perdidas SEGUIDAS tiram o motorista do ar") nunca chega a 2, porque o PRÓPRIO incremento se anula.
--
-- Achado testando de verdade (`test/dispatch-flow.test.ts`, "N20: duas ofertas perdidas SEGUIDAS..."):
-- depois de duas ofertas expiradas em sequência (mesmo motorista, nunca tocou `online` entre elas),
-- `consecutive_missed_offers` terminava em 0, não 2. Sem este teste contra o Postgres real, o bug passaria
-- batido — a rede ESTÁTICA/unitária nunca chamaria o gatilho de verdade.
--
-- ---------- O que muda ----------
-- A checagem de bloqueios e o reset de motivo/contador só acontecem quando é uma TRANSIÇÃO para online:
-- `TG_OP = 'INSERT'` (a linha nasce já online) OU `NOT OLD.online` (estava offline e virou true). Um
-- `UPDATE` que deixa `online` inalterado (já true, continua true) não re-dispara o reset — mesmo espírito
-- do comentário original ("recomeço" é a AÇÃO de ligar, não qualquer escrita posterior na mesma linha).
--
-- Mesma assinatura, mesmo corpo fora do trecho descrito — CREATE OR REPLACE FUNCTION, sem tocar o
-- gatilho (`driver_online_state_guard` continua `BEFORE INSERT OR UPDATE`) nem privilégio nenhum.
--
-- Zero downtime: substitui só a função. Nenhuma tabela é reescrita, nenhum índice é criado.
--
-- Reversão: docs/sql/rollback/0033_down.sql (devolve a função à forma da 0028, com o bug).

CREATE OR REPLACE FUNCTION driver_online_state_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_blocker TEXT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
    END IF;

    -- TRANSIÇÃO para online (nasce já online, ou estava offline e ligou agora) — nunca um UPDATE que só
    -- toca outra coluna (ex.: consecutive_missed_offers) com online já true antes e depois.
    IF NEW.online AND (TG_OP = 'INSERT' OR NOT OLD.online) THEN
        -- Mesma função da 0025 (driver_availability_blockers): suspenso, não aprovado, documento vencido etc.
        -- Reforço de defesa em profundidade — a API já confere isto ANTES de escrever (setAvailability); se
        -- um bug chegar aqui mesmo assim, o banco recusa.
        SELECT b.blocker INTO v_blocker FROM driver_availability_blockers(NEW.driver_id) b LIMIT 1;
        IF v_blocker IS NOT NULL THEN
            RAISE EXCEPTION 'driver_online_state: motorista não pode ficar online (%)', v_blocker
                USING ERRCODE = '23514', TABLE = 'driver_online_state', CONSTRAINT = 'driver_online_state_available';
        END IF;
        -- Voltar a ficar online (de propósito ou depois de forçado offline) é um recomeço: zera o motivo e
        -- o contador do N20. Mesmo espírito do "sair da suspensão exige autor" da 0025 — aqui não precisa de
        -- autor porque é o PRÓPRIO motorista decidindo, não uma decisão administrativa.
        NEW.offline_reason := NULL;
        NEW.consecutive_missed_offers := 0;
    END IF;
    RETURN NEW;
END;
$$;

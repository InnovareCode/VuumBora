-- Corrige um bug real entre migrações: a purga de cotações (0026, `purge_fare_quotes()` e
-- `fare_quotes_purge_deleted_account()`) foi escrita ANTES de `trips` existir (0027). Desde a 0027,
-- `trips.fare_quote_id` é NOT NULL REFERENCES fare_quotes(id) sem ON DELETE (1:1, UNIQUE) — e as duas
-- funções continuam tentando apagar QUALQUER fare_quotes velha/da conta excluída, inclusive a que uma
-- corrida real referencia. Isso bate direto na FK (23503 trips_fare_quote_id_fkey) e:
--   a) derruba `delete_account()` sempre que o passageiro excluído tem alguma corrida (pego por
--      `favorite-rating-safety-db.test.ts`, que cria uma corrida completed antes de excluir a conta);
--   b) derrubaria a rotina `quotes:purge` (scripts/purge-fare-quotes.mjs) assim que uma corrida real
--      passasse de 30 dias — não pego em teste porque `quote-purge.test.ts` nunca materializa a cotação
--      em corrida, só mede idade.
--
-- ---------- Decisão (a pedido do Atlas: qual lado está errado) ----------
-- A cotação SOBREVIVE enquanto uma corrida a referenciar — não é a FK que deve abrir mão de proteger.
-- Três motivos:
--   1. `trips.fare_quote_id` é NOT NULL e UNIQUE (`trips_fare_quote_key`, 0027): a corrida EXIGE essa
--      linha para existir; apagá-la por baixo da corrida não é "minimização", é quebrar a própria
--      corrida (os preços/parâmetros assinados em `fare_quotes.signature` ficam órfãos).
--   2. Isso já tem precedente nesta base: `delete_account()` (0022) é "exclusão é anonimização" — a
--      conta e as corridas dela FICAM (prova de aceite, trilha de auditoria, disputa de cobrança);
--      só o dado de IDENTIFICAÇÃO da conta é trocado por texto genérico. `trips` já guarda sua PRÓPRIA
--      cópia de origem/destino (origin_label/address/lat/lng, destination_*) e já sobrevive para sempre
--      à exclusão da conta sem gatilho de anonimização nenhum. Apagar a cotação (mesma PII, em outra
--      tabela) enquanto a corrida com a MESMA PII permanece não reduz exposição nenhuma — só quebra a
--      referência. A base real para reter aqui é LGPD art. 16, II/III (cumprimento de obrigação legal e
--      exercício de direito em processo, inclusive disputa de cobrança/CDC), não mais o consentimento.
--   3. A cotação SEM corrida (carrinho abandonado) não tem essa base nenhuma — continua sendo apagada
--      na hora pela exclusão de conta e aos 30 dias pela purga geral. Só a que uma corrida referencia
--      muda de comportamento.
--
-- ---------- O que muda ----------
-- As duas funções ganham `AND NOT EXISTS (SELECT 1 FROM trips t WHERE t.fare_quote_id = q.id)` na
-- condição de exclusão. Mesma assinatura, mesmo SECURITY DEFINER, mesmo search_path — CREATE OR REPLACE,
-- sem tocar gatilho nem privilégio. `quote-purge.test.ts` não muda de comportamento (nunca materializa
-- corrida); `favorite-rating-safety-db.test.ts` passa a reter a cotação da corrida completed na exclusão
-- da conta pelo passageiro E pelo motorista (ambos os `delete_account()` desse teste criam corrida antes).
--
-- Zero downtime: CREATE OR REPLACE FUNCTION em duas funções já existentes; nenhuma tabela é reescrita,
-- nenhum índice é criado, nenhuma trava longa.
--
-- Pendência registrada, NÃO resolvida aqui (fora da minha zona/do escopo desta correção): `trips` não
-- tem gatilho de anonimização quando a conta é excluída — a mesma PII de origem/destino (bairro, lat/lng,
-- label) que a cotação tinha já vive para sempre em `trips`, sem scrub. Se o jurídico decidir que
-- origem/destino de corrida PRECISA ser anonimizada na exclusão da conta, é migração nova tocando
-- `trips`, e teria de decidir o que sobra para a disputa de cobrança (provavelmente valor e data, não
-- endereço). Ver docs/juridico/pendencias-para-o-advogado.md.
--
-- Reversão: docs/sql/rollback/0030_down.sql (devolve as duas funções à forma da 0026, sem a exclusão).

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
    -- Nunca apaga cotação que uma corrida referencia (trips.fare_quote_id, 0027): ver nota no topo do arquivo.
    DELETE FROM fare_quotes q
     WHERE q.id IN (SELECT x.id FROM fare_quotes x
                     WHERE x.created_at < now() - interval '30 days'
                       AND NOT EXISTS (SELECT 1 FROM trips t WHERE t.fare_quote_id = x.id)
                     ORDER BY x.created_at
                     LIMIT p_batch_size);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

-- Conta excluída: a localização das cotações SEM corrida sai na hora. A que uma corrida referencia fica
-- (mesma retenção da própria corrida — ver nota no topo do arquivo).
CREATE OR REPLACE FUNCTION fare_quotes_purge_deleted_account() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    DELETE FROM fare_quotes q
     WHERE q.account_id = NEW.id
       AND NOT EXISTS (SELECT 1 FROM trips t WHERE t.fare_quote_id = q.id);
    RETURN NULL;
END;
$$;

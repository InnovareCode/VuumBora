-- Fatia C5b (M5): a COTAÇÃO (`POST /v1/quotes`, `quote-service.ts`) passa a dizer, por categoria, se há
-- motorista por perto (`availability`) e em que FAIXA de tempo ele chegaria (`pickupEtaRangeS`) — decisão
-- N23 da Nova (01/12/2026, `docs/decisoes-do-dono.md` M5-8). Sem valor fixo (campo sem fonte de dado
-- continua virando `'unknown'`/`null`, nunca um número com cara de medido), sem Matrix do Mapbox (o teto
-- de chamadas por minuto é o MESMO do despacho, caminho crítico) — só a MESMA elegibilidade de
-- `findCandidates` (`dispatch/repository.ts`) e a MESMA estimativa por linha reta (`haversineEstimate`,
-- `dispatch/matrix.ts`).
--
-- Os LIMIARES de classificação e a LARGURA da faixa são dado do operador (mesmo espírito do resto de
-- `dispatch_settings`, 0027: "mudam sem deploy"), não constante no código:
--   supply_high_min_drivers  — candidatos dentro de `max_radius_km` (já existe, 0027) pra virar 'high';
--                              1 a esse número menos 1 é 'low'; 0 é 'none'.
--   supply_eta_range_width_s — soma ao tempo do candidato mais próximo (linha reta) pra formar o MÁXIMO
--                              da faixa; o MÍNIMO é o próprio tempo medido. Nunca minuto exato.
--
-- Zero downtime: só `ADD COLUMN ... DEFAULT`, sem reescrever a tabela nem travar leitura. A linha semeada
-- de Natal (0027) ganha os dois valores pelo DEFAULT, sem UPDATE explícito.
--
-- Reversão: docs/sql/rollback/0034_down.sql.

ALTER TABLE dispatch_settings
    ADD COLUMN IF NOT EXISTS supply_high_min_drivers  SMALLINT NOT NULL DEFAULT 2,
    ADD COLUMN IF NOT EXISTS supply_eta_range_width_s SMALLINT NOT NULL DEFAULT 180;

ALTER TABLE dispatch_settings
    ADD CONSTRAINT dispatch_settings_supply_high_min_drivers_range CHECK (supply_high_min_drivers BETWEEN 1 AND 50),
    ADD CONSTRAINT dispatch_settings_supply_eta_range_width_range CHECK (supply_eta_range_width_s BETWEEN 30 AND 900);

COMMENT ON COLUMN dispatch_settings.supply_high_min_drivers IS
    'C5b (N23): candidatos dentro de max_radius_km pra classificar a cotação como availability=''high''.';
COMMENT ON COLUMN dispatch_settings.supply_eta_range_width_s IS
    'C5b (N23): largura somada ao tempo do candidato mais próximo (linha reta) pra formar o máximo de pickupEtaRangeS.';

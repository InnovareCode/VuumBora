-- `trips.final_distance_m`/`final_duration_s` hoje COPIAM o resultado da Mapbox Directions (a cotação,
-- fechada antes da corrida acontecer) em vez de medir o que de fato aconteceu. Troca: `final_distance_m`
-- passa a vir do rastro real (`trip_location_points`, 0028) entre `started_at` e `completed_at`, medido
-- pelo módulo puro `src/trips/distance-measurement.ts`; `final_duration_s` passa a ser
-- `completed_at - started_at` (nosso relógio, não o da Mapbox). `final_price_cents` NÃO muda — o
-- passageiro continua pagando o preço ACORDADO na cotação (D-06); esta migração não toca preço.
--
-- `implausible_track`: a soma passou de 500 km. Existe porque `final_distance_m` tem CHECK
-- `BETWEEN 0 AND 500000` na 0027 — enquanto o valor era cópia da cotação estourar era impossível, mas
-- medindo rastro a soma é livre, e um UPDATE recusado pelo CHECK deixaria a corrida PRESA em
-- `in_progress` (o motorista não conseguiria encerrar). Com isto a corrida fecha e o banco diz que a
-- medição não é de confiar, em vez de falhar.
--
-- N23 (regra do projeto): sem rastro suficiente para confiar, o campo fica NULL — NUNCA um número que
-- pareça medido. `final_distance_source` é a origem que o banco PRECISA concordar com o valor: o CHECK
-- abaixo torna impossível salvar `measured_gps` com `final_distance_m` nulo, ou `insufficient_track` com
-- `final_distance_m` preenchido — "o que pode ficar impossível no banco fica impossível no banco" (mesmo
-- raciocínio da 0027/0028), não "o código lembra de manter os dois em sincronia".
--
-- Corridas completadas ANTES desta migração ficam com `final_distance_source` NULL (não houve medição por
-- rastro — o valor que elas têm em `final_distance_m` é o antigo, copiado da cotação). O CHECK permite
-- `NULL` explicitamente por isto: não há como, nem motivo para, reclassificar histórico.
--
-- Zero downtime: só `ADD COLUMN ... NULL` (sem DEFAULT que force reescrita) + um CHECK que toda linha
-- existente já satisfaz trivialmente (coluna nova é NULL em todo mundo). Nenhuma tabela é travada para
-- leitura/escrita concorrente.
--
-- Privilégio mínimo: nenhuma mudança — `final_distance_source` é só mais uma coluna de `trips`, já
-- gravável por `vuumbora_api` via `applyTripTransition` (UPDATE já concedido na 0017).
--
-- Reversão: docs/sql/rollback/0036_down.sql

ALTER TABLE trips
    ADD COLUMN IF NOT EXISTS final_distance_source TEXT NULL;

ALTER TABLE trips
    ADD CONSTRAINT trips_final_distance_source_valid CHECK (
        final_distance_source IS NULL OR final_distance_source IN ('measured_gps', 'insufficient_track', 'implausible_track'));

-- A trava de consistência que faz a coluna valer a pena: a origem e o valor nunca podem se contradizer.
ALTER TABLE trips
    ADD CONSTRAINT trips_final_distance_source_consistency CHECK (
        final_distance_source IS NULL
        OR (final_distance_source = 'measured_gps' AND final_distance_m IS NOT NULL)
        OR (final_distance_source IN ('insufficient_track', 'implausible_track') AND final_distance_m IS NULL));

COMMENT ON COLUMN trips.final_distance_source IS
    'Origem de final_distance_m: measured_gps (medido do rastro real, 0028), insufficient_track (rastro insuficiente/ruim demais) ou implausible_track (soma acima de 500 km, o teto da 0027) — nos dois últimos final_distance_m fica NULL. NULL = corrida completada antes desta migração (valor antigo, copiado da cotação).';

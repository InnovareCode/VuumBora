---
name: project-m5-distancia-medida-do-rastro-0036
description: trips.final_distance_m/final_duration_s trocaram de cópia da Mapbox Directions para medição NOSSA do rastro (trip_location_points) — módulo puro, migração 0036, receita de teste com Postgres descartável
metadata:
  type: project
---

Feito em 02/12/2026. `trips.final_distance_m`/`final_duration_s` COPIAVAM o resultado fechado da cotação
(Mapbox Directions) em `completeTrip` (`apps/api/src/trips/driver-service.ts`). Trocado por medição real:

- **Módulo puro** `apps/api/src/trips/distance-measurement.ts` (`measureTripDistance`, `haversineMeters`).
  Sem `pg`, sem `Date.now()` — testável sem banco (`test/distance-measurement.test.ts`, 9 casos). Filtra
  `mocked` e `accuracy_m > MAX_ACCURACY_M` (75m — GPS urbano bom fica em 5-30m); descarta (sem avançar a
  referência) qualquer segmento cuja velocidade implícita passe `MAX_SPEED_MPS` (45 m/s ≈ 162 km/h —
  margem generosa sobre o limite legal de rodovia de 120 km/h, só rejeita teleporte de GPS de fato).
  Precisa de ≥2 pontos usáveis E ≥1 segmento aceito; senão `{ distanceM: null, source:
  'insufficient_track' }` (N23: nunca um número que pareça medido sem ser).
- **Migração 0036** (`apps/api/migrations/0036_add_trip_final_distance_source.sql` + rollback em
  `docs/sql/rollback/0036_down.sql`): `trips.final_distance_source` (`measured_gps` |
  `insufficient_track` | `NULL` para corrida completada ANTES da 0036). CHECK de consistência amarra os
  dois: `measured_gps` ⇒ `final_distance_m` não nulo; `insufficient_track` ⇒ nulo. Impossível no banco
  salvar os dois incoerentes — mesma filosofia da 0027/0028 (regra impossível fica impossível no banco).
- **`final_price_cents` não muda** — continua vindo só da cotação (D-06), intocado por esta mudança.
- **`final_duration_s`** agora é `completed_at - started_at` (nosso relógio), não mais o `duration_s` da
  cotação. Calculado com UM `new Date()` só (`completedAt`) reaproveitado para a coluna E para o cálculo,
  evitando dois `Date.now()` divergirem por milissegundos.
- **Repositório**: `findTripLocationPointsForDistance` (`apps/api/src/trips/repository.ts`) filtra
  `trip_location_points` por `trip_id` E `at BETWEEN started_at AND completed_at` — importante porque a
  trilha (0028) é gravada para QUALQUER status não-terminal (inclusive `driver_en_route`/`driver_arrived`,
  antes do embarque), não só `in_progress`; sem o filtro de janela a medição incluiria o trajeto até
  buscar o passageiro.

**Como testei contra Postgres real (36 migrações, `--test-concurrency=1`, 865 testes, 0 falhas):** mesma
receita de [[project_pp12_acrescimos_contrato]] — cluster descartável `initdb -A trust -U postgres -D
<scratchpad>` + `pg_ctl -o "-p 5493" start` (sem `-w`) + `createdb vuumbora_vega_0036_test` (precisa
terminar em `_test`) + `DATABASE_URL=postgres://postgres@localhost:5493/vuumbora_vega_0036_test
NODE_ENV=test node --import tsx --test --test-concurrency=1 test/*.test.ts`. Parei o cluster
(`pg_ctl stop -m fast`) ao terminar.

**Armadilha de teste que valeu a pena anotar:** para testar a medição com rastro real sem esperar minutos
de verdade, eu avanço a corrida até `in_progress` pela rota HTTP de verdade e depois **backdata
`started_at` por SQL direto** (`UPDATE trips SET started_at = now() - interval '5 minutes'` — permitido:
`trips_guard`, 0027, só valida mudança de STATUS, não bloqueia UPDATE de outras colunas sem trocar
status). Os pontos entram com `at = now() - 'N seconds'::interval` (passado real, dentro da janela de
10min que o gatilho de `trip_location_points` aceita). A distância ESPERADA no teste não depende de os
timestamps baterem exatamente com os do banco — `haversineMeters` entre coordenadas é independente do
tempo; só a decisão de ACEITAR o segmento (filtro de velocidade) depende do `at`, e escolhendo margens
confortáveis (poucos segundos entre pontos pertinho um do outro vs. threshold de 45 m/s) isso nunca varia
entre execuções.

Ver também [[project_f10_mapbox_natal_e_postgis]] (PostGIS não está instalado — por isso haversine em
JS puro, não `ST_Distance`) e [[project_pp12_acrescimos_contrato]] (receita do Postgres descartável).

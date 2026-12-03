---
name: project_m5_9_location_route_e_implausible_track
description: QA da fatia M5-9 (POST /v1/driver/locations sem teste próprio + implausible_track do measureTripDistance) — testes novos, mutação real provou o bug do accuracyM
metadata:
  type: project
---

APROVADO (02/12/2026). Duas lacunas que o Atlas apontou, ambas fechadas:

**1) `POST /v1/driver/locations` não tinha teste de integração** (só aparecia como linha de
tabela em `consent-gate-coverage.test.ts`). Escrevi `apps/api/test/driver-location-routes.test.ts`
(5 testes): accuracy chega em `driver_presence`, corpo sem `accuracyM` grava NULL, faixa fora do
CHECK é 400 ANTES de gravar, reenvio do mesmo `at` não duplica (UNIQUE `driver_id, at`), ponto fora
da janela do gatilho (30s futuro / 10min passado) é descartado em silêncio sem derrubar o lote.

**Mutação de prova (exigida pelo Atlas):** troquei `accuracyM: fix.accuracyM ?? null` por
`accuracyM: null` em `location-route.ts` — o teste 1 caiu (`null !== 18.5`). Restaurei depois;
`git diff` confirmou o arquivo voltou EXATAMENTE ao que o Atlas tinha deixado.

**Achado de fixture, não de produto:** `driver_presence.driver_id` e `trip_location_points.driver_id`
têm FK para `drivers(account_id)` (0028) — `accounts.account_type = 'driver'` sozinho NÃO basta para
gravar posição. Precisa de `driver_applications` + `link_driver_application` (linha `pending`, sem
veículo/documento) mesmo para o ping mais simples, sem corrida ativa. Quem for escrever fixture nova
pra essa área: comece daqui, não repita a busca.

**2) `measureTripDistance` com soma > 500km (`implausible_track`)**: faltava o teste da SOMA passar
do teto (`MAX_PLAUSIBLE_DISTANCE_M`, 500_000m — CHECK da 0027) tanto no módulo puro
(`distance-measurement.test.ts`) quanto pelo HTTP (`trip-lifecycle-routes.test.ts`, provando que a
corrida **FECHA** com `status=completed`, `final_distance_m=NULL`, `final_distance_source=
'implausible_track'`, em vez de travar em `in_progress`). Reverti o `if (distanceM >
MAX_PLAUSIBLE_DISTANCE_M)` e confirmei o teste HTTP falhar com **503** (o `UPDATE` que tentaria
gravar o valor fora do CHECK quebra a transação) — é literalmente o jeito de travar que o Atlas
descreveu.

Ver [[feedback_janela_do_gatilho_limita_distancia_simulavel]] pela técnica usada para fabricar as
duas pontas de >500km sem violar o gatilho de janela.

Suíte inteira: 872/872, `--test-concurrency=1`, 36 migrações, `npm run check` exit 0.

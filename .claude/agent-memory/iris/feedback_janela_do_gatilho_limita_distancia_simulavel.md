---
name: feedback_janela_do_gatilho_limita_distancia_simulavel
description: Pra testar implausible_track (>500km) via HTTP contra trip_location_points, o gatilho de janela (30s futuro/10min passado) impede fabricar os 2 pontos sem bypass — usar session_replication_role=replica
metadata:
  type: feedback
---

**Regra:** a janela do gatilho `trip_location_points_guard` (0028: `at` só entre `now-10min` e
`now+30s` NO INSTANTE DO INSERT) limita a distância MÁXIMA que um rastro "aceito" (sem bypass) pode
somar: `MAX_SPEED_MPS (45) × janela (≈630s) ≈ 28km`. Muito abaixo do teto de implausibilidade
(500km, [[project_m5_9_location_route_e_implausible_track]]). Inserir os pontos pela rota normal
(POST /v1/driver/locations) NUNCA vai conseguir produzir `implausible_track` — o próprio gatilho que
defende contra relógio adulterado impede o cenário de teste.

**Como testar de verdade:** inserir os 2 pontos direto por SQL com a credencial dona, dentro de uma
transação com `SET LOCAL session_replication_role = replica` (desliga o gatilho SÓ naquela
transação) — mesma receita de `quote-purge.test.ts#age` (envelhecer `fare_quotes`) e de
`geo-fare-db.test.ts`. Escolher `at` de cada ponto livremente (ex.: 5h atrás e 2min atrás) para ter
margem de velocidade plausível (distância/tempo < MAX_SPEED_MPS) — senão o segmento é descartado
como salto implausível e o teste prova `insufficient_track`, não `implausible_track` (achado de
harness, não de produto: eu mesma caí nisso na primeira tentativa de calcular o `dt`).

**Por quê isto importa:** se alguém tentar "provar" `implausible_track` inserindo pontos pela rota
HTTP normal (sem bypass), vai ficar preso tentando — e pode concluir, errado, que o cenário é
impossível de reproduzir ou que o bug não existe.

---
name: padrao-premium-telas
description: Padrão premium e fichas de tela dos apps (22/11/2026) — onde moram, o que a prancha manda, numeração das decisões (PP, D, plano D), lacunas de contrato achadas nas fichas das ondas 3 a 5
metadata:
  type: project
---
Em 22/11/2026 escrevi `docs/padrao-premium-telas.md` (régua, portão G-01..G-28 + G-07b, pedidos C-01..C-17, PP-1..PP-9,
divergências D-01..D-30) e as fichas em `docs/fichas-de-tela/`. À noite, as das ondas 3 a 5: P07–P11, P13, P14, M06–M10,
M12–M14. Sem ficha só P12 e M11 (bloqueadas pelas decisões 3–7 e 12).

**Why:** decisão 4 do dono (22/11): padrão premium e portão por tela. A prancha `referencias/alvo_{passageiro,motorista}_2026-11-22.png`
manda no VISUAL; o conteúdo segue `docs/decisoes-do-dono.md`. PP-1 (Jakarta), PP-2..PP-9 e D-30 (ícone de lista não é
amarelo) já estão decididos (`decisoes-do-dono.md:986-1010`).

**How to apply:**
- **Três numerações:** "D-xx" sem prefixo = linha da §18.2 do padrão; "plano D-xx" = `docs/plano-sistema.md` §14 (D-06 preço
  fechado, D-08/D-09 categorias, D-12 PIN de embarque, D-15 horário); "decisão N" = `decisoes-do-dono.md`. Já houve
  ambiguidade (P05 cita "D-08 e D-09" querendo dizer o plano).
- **PP-10..PP-15 e D-31..D-38** nasceram nas fichas e estão no `docs/fichas-de-tela/README.md` até o Atlas movê-las para o
  padrão. Antes de criar PP/D nova, continue dessa numeração.
- **Lacunas de contrato que as telas expõem** (conferir se a Vega já fechou): `TripDriverSummary` sem modelo/cor do veículo
  nem nota; `RideOffer` sem distância/duração da viagem; não há rota de histórico do motorista; o campo da oferta é
  `estimatedPayout` (repasse), então o rótulo é "Ganho estimado", não "Valor da corrida".
- Em telas de motorista com navegação externa (M08, M09) a prancha não tem mapa, e o princípio 6 cede (D-35).
- Ler o código antes de afirmar "hoje": entre o inventário (manhã) e as fichas (noite) a M05 mudou inteira e a oferta virou
  componente órfão. Nada das fichas foi medido renderizado (ver [[medicao-visual-expo-web]]).
- Ver [[paleta-vuumbora]], [[regra-amarelo-site]], [[project-tipografia-vuumbora]].

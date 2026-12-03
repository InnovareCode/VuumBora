---
name: project_m05_dado_falso_e_d17_tempo_online
description: M05 (Home do motorista) tinha "São Paulo - SP"/"R$ 247,90"/"12"/"4,95"/"92%" fixos no código fora do modo simulado — corrigido (03/12/2026) para estado vazio honesto + "Tempo online hoje" real (D-17).
metadata:
  type: project
---

**Pedido do Atlas (03/12/2026):** `apps/driver/app/(app)/index.tsx` mostrava 5 valores fabricados
sem nenhum `sessionMode==='mock'` ao redor — só um `MockBadge "dados de exemplo"` avisava, mas não
existe endpoint de ganhos (M11), corridas ou avaliação. A correção pedida NÃO foi trocar a cidade
por outra mock (ex. Natal): foi **não inventar**.

**O que mudou:**
- `DailySummarySection` (`apps/driver/src/components/home/DailySummarySection.tsx`): ganhos/
  corridas/avaliação viraram `PLACEHOLDER` ('—') SEMPRE (não só quando `!approved`) — não há API
  para nenhum dos três. O selo "dados de exemplo" saiu: nada ali é mais fabricado.
- **"Taxa de aceitação" → "Tempo online hoje"** (lacuna 7/D-17, `docs/padrao-premium-telas.md:637`):
  única métrica real das 4, medida no dispositivo por `useOnlineDurationSeconds` (novo hook,
  `apps/driver/src/components/home/useOnlineDuration.ts`) — soma por SEGMENTOS o tempo em que
  `isOnline` ficou `true` desde que a Home montou (não persiste entre reaberturas do app: ainda não
  há "hoje" sem servidor, mas nunca inventa um número — zero até o motorista ficar online 1ª vez).
  `formatOnlineDuration` no mesmo arquivo: "0 min" / "45 min" / "1h 20min".
- `DriverMapPreview` (`cityLabel` virou opcional): "São Paulo - SP" saiu do `index.tsx` sem
  substituto — o app de motorista **não tem `locationPort`** (só o passageiro tem, PP-8), então
  "dado real ou ausente" aqui só podia ser "ausente". O chip de cidade (pílula no canto do mapa
  ilustrativo) some quando `cityLabel` não vem; `accessibilityLabel` também se adapta.

**Medido (Playwright, `tools/qualidade-tela`, 390×844, offline e online):** grade mostra "—"/"—"/
"—"/tempo real nos dois estados; sem selo "dados de exemplo"; mapa ilustrativo sem chip de cidade.
Prints em memória só na sessão (não versionados).

**O mapa ilustrativo em si (`DriverMapPreview`, selo "mapa ilustrativo") não mudou** — fica fora
desta fatia (não é M09/A6, ver [[project_a6_mapa_real_corrida_e_destino]]), continua placeholder.

Relacionado: [[project_vuumbora_overview]], [[feedback_mockbadge_honestidade_por_modo]] (mesmo
princípio: selo tem que seguir o MODO/a existência real do dado, não só decorar).

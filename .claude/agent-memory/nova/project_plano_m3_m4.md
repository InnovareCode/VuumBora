---
name: project-plano-m3-m4
description: Decisões N1-N9 do plano M3 (documentos) e M4 (geo/cotação) de 27/11/2026 — lista de documentos como dado, vínculo por e-mail, sem PostGIS, storage Magalu br-se1
metadata:
  type: project
---
Plano em docs/plano-m3-m4.md (27/11/2026). Decisões que tomei e não devo reabrir sem motivo novo:
- Lista de documentos é dado (`document_requirements` versionada, semente federal `provisional`), não enum; STTU entra como versão nova.
- Vínculo candidatura→conta motorista: mesmo e-mail normalizado, conta com e-mail verificado + candidatura aprovada (driver_applications não tem CPF).
- `drivers.status` vira approved sozinho ao aprovar o último documento obrigatório; view-url é POST (grava audit_log).
- Busca de endereço pelo servidor (Geocoding v6 + Search Box + `curated_places` no banco); pino com confirmação sempre.
- Sem PostGIS no M4: polígono em jsonb + ponto-no-polígono puro no domain.
- Tarifa versionada com `is_test`; produção recusa tarifa de teste (`503 fare_not_configured`, `ALLOW_TEST_FARES`).
- Storage: recomendei Magalu Cloud br-se1 (reais, jurisdição BR, S3-compatível), AWS sa-east-1 como plano B; MinIO local descartado. Preço da Magalu NÃO confirmado (calculadora carrega por JS).

**Why:** STTU e decisão 7 abertas não podem travar o início; volume de documentos é ~3 GB, custo irrelevante, decide jurisdição.
**How to apply:** Vega é o gargalo (zona única apps/api/src) — ordem D3, D4, G2, D5, G3, G4, G5. Migrações 0024 (M3) e 0025 (M4).

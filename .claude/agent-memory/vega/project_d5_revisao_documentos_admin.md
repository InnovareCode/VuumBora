---
name: project-d5-revisao-documentos-admin
description: Fatia D5 (27/11/2026) — rotas /v1/admin de revisão de documentos, idempotência sem hash na trilha, reativação em porta à parte, job diário de vencimento sem estado, exceção do birthDate
metadata:
  type: project
---

Entregue sem commit. Rotas em `apps/api/src/routes/admin-document-review-route.ts` (fila, detalhe, view-url, aprovar,
recusar, motivos, suspender, reativar). Contrato: `packages/api-client/src/admin/types.ts`.

**Decisões que o código não explica:**
- Idempotência de aprovar/recusar SEM coluna nova: a `Idempotency-Key`, a validade e o código do motivo ficam no `after`
  da linha `document.approved/rejected`; a nota da recusa é conferida contra a `review_note` do próprio documento.
  NUNCA hash da nota na trilha (D5-S1 do Órion: SHA-256 sem segredo sobre texto curto se quebra por dicionário, e a
  trilha sobrevive à exclusão da conta). Escolhi isso em vez de HMAC: nada de chave nova nem de resíduo.
- Trilha nunca guarda texto livre: nem a nota interna da recusa, nem o motivo da suspensão (a trilha é append-only e
  sobrevive à exclusão da conta; a linha do motorista é apagada). Teste prova as duas.
- Motivo de suspensão 10..500 (CHECK `drivers_suspension_reason_len`), não 1000 como o K0 dizia; catálogo corrigido.
- `reinstate` virou porta À PARTE (`DriverReinstatementPort`): o espelho do painel (`apps/admin/contract/`) confere
  `DocumentReviewPort` por igualdade estrita e quebraria o `npm run check` com método novo.
- N4: `UPDATE ... AND status = 'pending' AND NOT EXISTS (blockers)` na transação da aprovação; suspenso não volta.
- Aprovar substitui o aprovado anterior do mesmo tipo/veículo; aprovar CNH copia a validade para `drivers.cnh_expires_on`.
- Detalhe devolve `birthDate` (exceção consciente ao "nunca lido de volta" de `birth-date.ts`: o revisor confere com a
  CNH); auditado como `driver.viewed`.
- Fila filtra pelo status do BANCO (aprovado vencido aparece como `approved` até o job diário marcar `expired`).

**Job diário de vencimento (feito):** `npm run documents:expiry` (script de operador, cron do Easypanel, papel restrito
basta); sem estado (um aviso por marco por DIA; rodar 2x no dia repete; dia perdido: `--now=`); trava consultiva contra
execução simultânea; dia LOCAL da cidade; o passo de vencimento usa a referência E `city_today` (senão o gatilho derruba a
rotina com `--now` no futuro). Exatidão de "um aviso só" pediria tabela nova (migração + rollback em docs/sql, fora da zona).
**birthDate:** exceção registrada em `birth-date.ts`, `driver-repository.ts` e `docs/revisao-seguranca-s1-rodada3.md`.
O espelho do painel ainda tem os códigos antigos e "10 a 1000" — zona da Lyra C.
Ver [[project-d3-d4-documentos-motorista]] e [[feedback-fastify-hook-async-recusa-nao-para]].

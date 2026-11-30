---
name: project-k0-contratos-m3-m4
description: Fatia K0 (27/11/2026) — contratos do M3 (documentos do motorista, fila do painel) e do M4 (área, busca, cotação, tarifa) em packages/api-client + regras puras em packages/domain; decisões que o código não explica e acréscimos ao §3 que a Nova precisa conferir
metadata:
  type: project
---

Entregue sem commit (o Atlas commita). Fonte: `docs/plano-m3-m4.md` §3. Leia antes de D4/D5/G3/G4/G5
(as rotas reais têm de responder IGUAL ao mock).

**Erro único mock = http:** `src/server-error.ts` (`apiErrorFromServerReply` + catálogo por área com
`{status, message, field}`; `catalogError` no mock). 413/422 viram `validation` (a identidade não usa
esses status e ficou intocada: duplicação consciente, não refatorei `identity/errors.ts`). O http das
rotas novas DEVE chamar `apiErrorFromServerReply(reply, fieldsOfCatalog(CATALOGO))`.

**Decisões que mudaram contrato existente (apps não usavam, `npm run check` verde):**
- `not_eligible` virou `document_expired` em `AvailabilityConflictReason`, e o erro agora leva `code`.
- `DriverJourneyPort.verification()` SAIU: a verificação é `DriverOnboardingPort.verification()` (forma §3).
- `VerificationStatus` (domain/driver) mudou de valores: os da ficha M04 + `suspended`.
- Ride mock ganhou `availabilityGate` (passe `onboarding.control.goOnlineBlocker`).

**Acréscimos ao §3 (propostas minhas, Nova confere):** `DriverVerification.onboarding`
{profileSubmitted, vehicleRegistered}; `409 driver_not_linked`; `409 document_under_review` (um por tipo
em análise; nova URL abandona a pendente → submit dela 404); `409 invalid_transition` no submit;
`422 invalid_expires_on` (obrigatório se `hasExpiry`, proibido se não, ≥ hoje); `502 geo_unavailable`;
ordem da cotação 400 → 503 fare → 422 área → 502 rota → 422 curta; polilinha precisão 5.

**Regras puras novas no domain** (puxei ponto-no-polígono do G2 porque o mock precisava): `service-area.ts`
(borda conta dentro, buraco não, lança em polígono malformado), `quote.ts`, `polyline.ts`, `cpf.ts`,
`driver/onboarding.ts` (derivação do estado, N4, `goOnlineBlocker`, "hoje" em Natal UTC−3). O G2 fica só
com `computeFare` + arredondamento "uma vez no total" (o `calculateFare` atual arredonda por componente;
o mock usa ele, de propósito, até o G2).

**Aberto:** aprovado com exigência NOVA obrigatória ainda não enviada (lista da STTU como versão nova)
pode ficar online pela regra atual — `goOnlineBlocker` só olha vencido. Decisão de produto.

**Armadilhas desta fatia:** (1) guarda `isRecord(x): x is Record<string, unknown>` aplicada a parâmetro
de interface só com opcionais estreita para o índice e quebra com TS4111 — use checagem sem guarda.
(2) Teste "a nota interna não vaza" deu falso positivo porque o TEXTO do motivo do catálogo continha a
mesma palavra da nota: use marcador único. (3) Heredoc com crase quebrou de novo; scripts de edição via
Write + `python3 arquivo.py` funcionaram. Mutação em cópia (`cpSync` sem node_modules + junction): 17/17.
Ver [[project-contratos-corrida-api-client]] e [[feedback-teste-mutacao-e-banco-compartilhado]].

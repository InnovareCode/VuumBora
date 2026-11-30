---
name: project-d3-d4-documentos-motorista
description: Fatias D3 (DocumentStorage S3 + local) e D4 (7 rotas /v1/driver/*) de 27/11/2026 — decisões que o código não explica, códigos novos no contrato K0, pendências para D5/Nova/Vulcano e como provar contra Postgres real
metadata:
  type: project
---

Entregue sem commit (o Atlas commita). Contrato: `packages/api-client/src/driver/onboarding-types.ts`.

**Códigos acrescentados ao K0 (Nova confere):** `403 not_driver_account`, `409 application_already_linked`,
`409 cpf_locked` (CPF informado não troca), `409 cnh_locked`, `409 cpf_in_use`, `409 vehicle_not_registered` (CRLV sem
veículo), `503` sem armazenamento, `429` teto por conta do upload-url (`DRIVER_UPLOAD_URLS_PER_HOUR`, padrão 30).
Catálogo novo `DRIVER_AVAILABILITY_ERRORS`. `409 email_not_verified` é INALCANÇÁVEL pela API (sessão exige e-mail
verificado → 401 antes); fica só no mock.

**Decisões:** trava da CNH = já há dados de CNH gravados E documento cnh `submitted` ou `approved` dentro da validade;
vencida destrava (renovação). Na renovação aprovada, `drivers.cnh_expires_on` fica velho (D5 deveria atualizar ou o
suporte). Veículo: mesma placa+marca+modelo+ano = mesmo id (só cor muda); qualquer outra = carro novo, o anterior fica
`inactive` e os documentos dele `superseded`. Disponibilidade: status (pendente/suspenso/sem vínculo) → `driver_not_approved`;
senão `document_expired` se houver; qualquer outra pendência (ex.: CRLV do carro novo) → `driver_not_approved`.
Portão de aceite só com `online: true` (`onlyWhen`). `online:true` sem blockers devolve `phase: 'online'` SEM gravar
nada (estado online é M5). CPF/CNH comparados NO BANCO (não saem do repositório). Nascimento: valida 18+ e só preenche
`accounts.birth_date` se nulo (nunca lê de volta).

**Armazenamento:** env próprio fora de `env.ts` (`lib/document-storage-config.ts`), falha fechada; local recusa
produção. S3: `requestChecksumCalculation: WHEN_REQUIRED` (senão a URL leva CRC32 de corpo vazio), cabeçalhos
`x-amz-checksum-sha256`/`x-amz-meta-sha256` em `unhoistableHeaders`. Vencimento NO PROVEDOR não provado (sem bucket).

**Mock alinhado na D5:** `documents/mock-store.ts` agora usa os tipos e os 11 motivos do banco; o espelho do painel (`apps/admin/src/api/documentReviewMock.ts`, Lyra C) ainda não.

**Como provar:** cluster próprio `initdb -E UTF8 --locale=C` na porta 5497 (scratchpad `pg5497`), banco
`vuumbora_d4_test`, `DATABASE_URL=... npm test`. Prova e2e do adaptador http contra a API escutando: script
`scratchpad/e2e-driver-http.mts` (deepEqual de cada erro com `catalogError` do mock).
Ver [[project-k0-contratos-m3-m4]] e [[feedback-fastify-hook-async-recusa-nao-para]].

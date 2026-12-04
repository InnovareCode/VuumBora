---
name: project-d7-fluxo-real-qa
description: QA do fluxo REAL (não-mock) de envio e revisão de documento do motorista, ponta a ponta via HTTP + Postgres real + SMTP falso real + storage local real (03-04/12/2026) — APROVADO, achado de mensagem de erro do teto de validade
metadata:
  type: project
---

**O que foi provado, pela primeira vez com documento de verdade (nunca só mock/unitário):** candidatura
pública → aprovação pelo admin (`operacao`) → cadastro do motorista (`/v1/auth/register`) → verificação de
e-mail com código capturado de um SMTP falso REAL (`smtp-server` em processo próprio, `SMTP_ALLOW_INSECURE_DEV=true`)
→ login → `link-application` → onboarding (CPF/CNH/endereço) → veículo → **upload real** de CNH (PNG 220×220
azul sólido, gerado à mão com zlib, sem libs de imagem) e CRLV (PDF mínimo válido) pelo fluxo de 3 passos
(`upload-url` assinado → `PUT` no storage local real → `submit`) → revisão pela UI do admin de verdade
(Playwright, Chromium real): abri a imagem (`Ver documento`, URL assinada, `<img>` renderizado — PROVA visual,
não suposição), **aprovei o CRLV** (com data de validade) e **recusei a CNH** (motivo do catálogo), em 1440 e
em 390.

**Achado (menor, não bloqueia):** o erro `422 invalid_expires_on` tem UMA mensagem fixa — "Data de validade
ausente, inválida ou já passada." — para TRÊS causas diferentes (`expiresOnProblem` em
`apps/api/src/domain/document-review.ts`): campo vazio, data já passada, E data ALÉM do teto do tipo
(`document_types.max_validity_days`: 731 dias pro CRLV). Entrei com uma data futura válida (2029) e levei
esse erro — a mensagem não cobre "data longe demais", um revisor real pode achar que digitou errado.
`ApproveDocumentDialog.tsx` também não mostra o teto (decisão deliberada, documentada no cabeçalho do
componente: "o contrato não diz ao painel quais tipos vencem"). Vale a Vega ou a Lyra decidirem se querem uma
mensagem mais específica quando o motivo for especificamente o teto.

**Arquitetura confirmada:** o app do MOTORISTA (`apps/driver`) ainda não tem nenhuma tela ligada às rotas
`/v1/driver/documents/*` — só existe `MockDriverOnboarding` (`onboardingClient.ts`: "Só existe o adaptador
mock no api-client; o http entra com as rotas do D4"). Por isso "fluxo real" aqui foi necessariamente por
HTTP direto (script), não pela UI do app motorista — não existe UI pra isso ainda. Isso é lacuna de
arquitetura conhecida, não um atalho meu.

**Ambiente usado (reprodutível):** Postgres 18 descartável porta própria + migração como dono +
`ALTER ROLE vuumbora_api LOGIN` (ver [[feedback-harness-f07b]]) + `.env` com
`DOCUMENT_STORAGE_DRIVER=local` (objetos só em MEMÓRIA do processo da API — somem ao reiniciar, cuidado ao
reaproveitar) + `SMTP_ALLOW_INSECURE_DEV=true` apontando pro SMTP falso + `LEGAL_DOCUMENTS_BASE_URL` dummy
(não precisa ser servida de verdade; só o `sha256`/versão publicados via `legal:publish --sha256=...` importa
pro cadastro) + dois admins novos (`operacao`, sem 2FA obrigatório; `revisor_documentos`, idem) pra separar
quem aprova candidatura de quem revisa documento.

Ver [[feedback-harness-d7-fluxo-real]] para as armadilhas (a mais cara: `.env` compartilhado entre agentes).

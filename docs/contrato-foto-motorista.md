# Foto do motorista: contrato (01/01/2027)

Pedido do dono: o passageiro confere quem chegou pela foto, e a foto ajuda a impedir que outra pessoa use a conta de um
motorista aprovado. Todo erro segue o envelope do projeto (`{ ok: false, error: { code, message } }`).

## Regras

- A foto é o documento `profile_photo`, que já existe: mesmo envio, mesma aprovação no painel. Agora é tirada **na hora**,
  pela câmera do app, sem galeria. JPEG quadrado de 720 px, sem dados de localização dentro do arquivo
  (o servidor tira os metadados de novo antes de entregar ao passageiro; outro formato é recusado com `invalid_body`).
- Trocar a foto é um envio novo. A atual continua valendo até a nova ser aprovada.
- Sem foto aprovada o motorista não fica online. Quem vê a foto: o passageiro daquela corrida e a equipe do painel.
- Selfie de conferência: pedida ao ficar online, a cada `selfie_check_interval_days` dias (0 = desligada) ou depois de um
  aviso do passageiro. Enviada, o motorista já fica online; uma pessoa da equipe compara depois. Igual: o arquivo é apagado na hora.

## Motorista (sessão do motorista)

- `PUT /v1/driver/availability` ganha três recusas `409`:
  - `photo_required`: "Tire sua foto para ficar online. O passageiro confere quem está chegando."
  - `photo_under_review`: "Sua foto está em análise. Assim que for aprovada, você pode ficar online."
  - `selfie_required`: "Confirme que é você com uma selfie para ficar online."
- `GET /v1/driver/availability` pode trazer `reason: "selfie_required"`: o aviso de um passageiro ou uma selfie que não deu para
  ver tiram o motorista de novas corridas. O app não diz que foi um passageiro.
- `POST /v1/driver/identity-check/upload-url` `{ contentType: "image/jpeg", sizeBytes, sha256 }` →
  `{ checkId, uploadUrl, method: "PUT", headers, expiresAt }` (igual ao envio de documento, com `checkId`). Até 2 MB.
  `409 selfie_not_required` quando não há pedido aberto.
- `POST /v1/driver/identity-check/:id/submit` → `{ status: "submitted" }`. `409 upload_missing`, `404 not_found`.
- `GET /v1/driver/verification` traz `photoUrl?` com a foto aprovada em uso (a antiga, enquanto a nova está em análise).
- A foto usa o que já existe: `POST /v1/driver/documents/upload-url` com `typeCode: "profile_photo"` e `.../:id/submit`.

## Passageiro

- `driver.photoUrl?: string` (URL https completa) em `GET /v1/trips/current`, `GET /v1/trips/:id` e no histórico. A URL muda
  no máximo uma vez por hora, vale de uma a duas horas e dispensa cabeçalho.
- `POST /v1/trips/:id/driver-mismatch` `{}` com `Idempotency-Key` → `{ alertId }`. Só com motorista atribuído e corrida não
  encerrada (`409 invalid_transition`); corrida de outra pessoa é `404`. Avisa o painel e pede selfie ao motorista
  (o mesmo passageiro contra o mesmo motorista só pede selfie uma vez a cada 30 dias; o aviso à equipe sai sempre).

## Painel (`dono` e `revisor_documentos`; mutação com CSRF)

- `GET /v1/admin/identity-checks` → `{ items: [{ checkId, driverId, driverName, reason: "periodic" | "passenger_report",
  submittedAt }] }`: só as que esperam conferência, mais antiga primeiro, até 50. `passenger_report` vem antes.
- `POST /v1/admin/identity-checks/:id/view` `{}` → `{ selfieUrl, photoUrl: string | null, expiresAt }` (auditado, vale até 5 min).
- `POST /v1/admin/identity-checks/:id/decide` `{ decision: "match" | "unclear" | "different_person" }` com `Idempotency-Key` →
  `{ checkId, decision }`. `unclear` pede outra selfie; `different_person` suspende o motorista na hora. `409 invalid_transition`
  se já decidida com outra resposta, `403 own_registration`, `404 not_found`.
- `GET /v1/admin/safety-alerts`: cada item ganha `kind: "sos" | "driver_mismatch"`.

# Contrato: Configurações > Backup

Referência de produto (só leitura, não copiar marca): InnoChat `/admin/backup`. Visual: o do painel VuumBora.

## Quem faz o quê
- **API** (papel restrito `vuumbora_api`): configuração, pedidos e leitura. Nunca lê o banco inteiro, nunca fala com o Google, nunca abre segredo do backup.
- **Serviço de backup** (`apps/backup`, conta dona do banco, container `vuumbora-backup`): executa agendamento, cópia, conferência, Drive e pedidos.
- **Trabalhador** (`worker.ts`): só os e-mails (falha, atraso, serviço sem sinal). Tem o SMTP e continua vivo se o serviço de backup cair.
- **Painel**: só `dono`.

## Segredos: caixa lacrada
Nenhuma variável nova para o dono colar. No primeiro boot o serviço cria um par X25519; a privada fica em `/backups/.service-key` (0600) e a pública vai para `backup_service`. A API lacra para essa pública; só o serviço abre.
- Formato `v1.<keyId>.<efêmera>.<iv>.<cifra+tag>` (base64url): X25519 efêmera, HKDF-SHA256 (salt = efêmera || pública, info = `vuumbora-backup:v1:<campo>`), AES-256-GCM com AAD = `<campo>`. `keyId` = 16 hex do SHA-256 da pública (32 bytes crus).
- Campos: `google_client_secret`, `backup_key`, `server_master_key`, `google_code`, `google_refresh_token`.
- Implementação espelhada em `apps/api/src/lib/sealed-box.ts` (lacra) e `apps/backup/src/sealed-box.ts` (abre e lacra), com o mesmo vetor de teste em `docs/vetores/backup-sealed-box.json`.
- `server_master_key` = `ADMIN_TOTP_ENCRYPTION_KEY`. Vai na cópia porque sem ela os documentos, o 2FA e o SMTP restaurados não abrem. É lacrada ao gerar a chave de backup.

## Assinatura: o banco sozinho não manda no serviço
A caixa lacrada protege a LEITURA dos segredos; a pública é legível, então qualquer um que escreva no banco com o papel da API saberia lacrar. Por isso o serviço só obedece ao que vier ASSINADO com uma chave que não está no banco.
- Chave de assinatura = HKDF-SHA256(`ADMIN_TOTP_ENCRYPTION_KEY`, info `vuumbora-backup:assinatura:v1`), 32 bytes. A API já tem a variável. Sem ela, as rotas que assinam respondem 503.
- O serviço NÃO aprende a chave pelo banco. A variável `BACKUP_SIGNER_FINGERPRINT` do contêiner `vuumbora-backup` traz a impressão (SHA-256, 64 hex) da única chave aceita; ela não é segredo e sai de `node scripts/impressao-assinatura.mjs` no contêiner da API. Ausente, inválida ou diferente = recusa; a rotina antiga não depende dela.
- `settings_version` (BIGINT, ms do relógio, sempre crescente) entra no MAC. O serviço guarda a maior já aceita em `/backups/.settings-version`, conferida a cada volta do laço, e recusa linha mais antiga. Depois de restaurar um banco antigo, basta salvar as credenciais e gerar a chave de novo no painel.
- Antes de reassinar, a API confere a assinatura atual: o que não conferir é descartado, nunca reassinado.
- `backup_settings.settings_mac` = HMAC-SHA256 sobre a serialização canônica (JSON de lista, ordem fixa, com rótulo) de `google_client_id`, `google_client_secret_sealed`, `backup_key_sealed`, `backup_key_fingerprint`, `server_master_key_sealed`, `settings_version`. A API recalcula, na mesma transação com a linha travada, ao salvar credenciais e ao gerar ou trocar a chave. `server_master_key_sealed` passa a ser gravada também ao salvar credenciais, porque a conexão pode vir antes da chave.
- `connect`: o conteúdo lacrado leva `{code, redirectUri, mac}`; o `mac` cobre rótulo, `code`, `redirectUri` e `requested_by`.
- Assinatura ausente ou errada: nenhuma cópia nova, nenhuma conexão, nada sobrescrito; `error_code = settings_untrusted`, e-mail ao dono, e a rotina anterior segue se a nova nunca foi ligada.
- Horário, prazo e liga/desliga não são assinados: mexer neles atrasa ou desliga a cópia (gera aviso), mas não desvia dado.

## Tabelas (migração 0069)
| Tabela | Escreve | Conteúdo |
|---|---|---|
| `backup_service` (singleton) | serviço | `public_key`, `key_id`, `heartbeat_at`, `version`, `documents_available`, `legacy_active` |
| `backup_settings` (singleton, nasce desligada) | API | `enabled`, `hour_local` 0-23 (padrão 3), `retention_days` 1-365 (14), `alert_after_hours` 25-720 (36), `include_documents` (true), `google_client_id`, `google_client_secret_sealed`, `backup_key_sealed`, `backup_key_fingerprint`, `backup_key_created_at`, `server_master_key_sealed`, `settings_mac` (HMAC-SHA256 hex, §"Assinatura"), `settings_version`, `activated_at` (primeira vez que ligou), `updated_at`, `updated_by` |
| `backup_google_connection` (singleton) | serviço | `email`, `refresh_token_sealed`, `folder_id`, `connected_at`, `status` `disconnected/connected/revoked` |
| `backup_oauth_states` | API | `nonce_hash`, `admin_id`, `expires_at`, `used_at` |
| `backup_requests` | API insere; serviço atualiza | `id`, `kind` `run/verify/test_connection/connect/disconnect/refresh_files`, `payload_sealed`, `file_id`, `status` `queued/running/done/failed`, `error_code`, `result` jsonb, `requested_by`, datas. No máximo um aberto por `kind` |
| `backup_runs` | serviço | `id`, `kind` `copy/verify`, `trigger` `scheduled/manual/legacy`, `status` `running/success/failed`, `started_at`, `finished_at`, `size_bytes`, `tables_count`, `documents_count`, `file_name`, `key_fingerprint`, `error_code`, `error_detail` (sem segredo, até 300) |
| `backup_files` | serviço | `drive_id`, `name`, `created_at`, `size_bytes`, `key_fingerprint` (null = formato antigo) |
| `backup_alerts` | API/trabalhador | `kind`, `reference`, `sent_at`; único por (`kind`,`reference`) |

O papel `vuumbora_api` só tem SELECT no que o serviço escreve. Trocar a `public_key` pela API permitiria ler segredos: tem de dar 42501.

## Rotas (`/v1/admin/settings/backup`, `dono`, CSRF nas mutações, envelope `{ok,data|error}`)
| Rota | stepUp | Corpo | Resposta |
|---|---|---|---|
| `GET /` | | | `BackupOverview` |
| `GET /runs?page=` | | | `{items: BackupRun[], page, pageSize: 10, total}` |
| `GET /files?page=` | | | `{items: BackupFile[], page, pageSize: 10, total}` |
| `GET /requests/:id` | | | `BackupRequest` (a tela consulta a cada 2 s) |
| `POST /` | sim | `{enabled,hourLocal,retentionDays,alertAfterHours,includeDocuments,stepUp}` | `BackupOverview` |
| `POST /google/credentials` | sim | `{clientId,clientSecret?,stepUp}` | `BackupOverview` |
| `POST /google/start` | sim | `{stepUp}` | `{url}` |
| `POST /google/finish` | | `{code,state}` | 202 `BackupRequest` |
| `POST /google/disconnect` | sim | `{stepUp}` | 202 `BackupRequest` (desliga o automático) |
| `POST /key` | sim | `{replace: boolean, stepUp}` | `{key, fingerprint, createdAt, fileName, fileText}` uma única vez, `Cache-Control: no-store` |
| `POST /run`, `/verify`, `/test-connection`, `/files/refresh` | | `{fileId?}` só no verify | 202 `BackupRequest` |

```ts
type BackupHealth = 'ok' | 'late' | 'never' | 'off' | 'service_down';
interface BackupOverview {
  health: BackupHealth;
  service: { online: boolean; lastSeenAt: string | null; documentsAvailable: boolean; legacyActive: boolean };
  schedule: { enabled: boolean; hourLocal: number; retentionDays: number; alertAfterHours: number; includeDocuments: boolean; nextRunAt: string | null };
  google: { clientId: string | null; hasClientSecret: boolean; redirectUri: string; status: 'disconnected' | 'connected' | 'revoked'; email: string | null; connectedAt: string | null };
  key: { fingerprint: string | null; createdAt: string | null; needsNewKey: boolean };
  lastSuccess: BackupRun | null; lastVerify: BackupRun | null;
  openRequests: BackupRequest[];
  missing: ('service' | 'google_credentials' | 'google_connection' | 'key')[];
}
interface BackupRun { id: string; kind: 'copy'|'verify'; trigger: 'scheduled'|'manual'|'legacy'; status: 'running'|'success'|'failed'; startedAt: string; finishedAt: string|null; sizeBytes: number|null; tablesCount: number|null; documentsCount: number|null; fileName: string|null; keyFingerprint: string|null; errorCode: BackupErrorCode|null; errorDetail: string|null }
interface BackupFile { id: string; name: string; createdAt: string; sizeBytes: number|null; keyFingerprint: string|null; opensWithCurrentKey: boolean; driveUrl: string }
interface BackupRequest { id: string; kind: string; status: 'queued'|'running'|'done'|'failed'; errorCode: BackupErrorCode|null; result: Record<string, unknown>|null }
type BackupErrorCode = 'google_denied'|'google_client_invalid'|'google_no_refresh_token'|'google_revoked'|'google_quota'|'network'|'dump_failed'|'documents_failed'|'key_missing'|'key_mismatch'|'file_corrupt'|'no_backup'|'service_key_changed'|'settings_untrusted'|'busy'|'unknown';
```
Erros HTTP próprios: 409 `backup_incomplete` (ligar ou copiar faltando algo; `missing`), 409 `backup_busy`, 409 `backup_key_exists` (sem `replace`), 503 `backup_service_offline` (sem sinal do serviço, nunca houve ou o heartbeat venceu — `run`/`verify`/`test-connection`/`files/refresh`/`connect`/`google/credentials`/`key`), 503 `backup_signing_unavailable` (`ADMIN_TOTP_ENCRYPTION_KEY` ausente — nenhuma rota que assina grava sem ela), 400 `google_state_invalid`. Falha de stepUp: a mesma das outras configurações.

## Google
Cliente OAuth do tipo Web, escopo `drive.file`, `access_type=offline&prompt=consent`. Retorno = `<origem do painel>/settings/backup`: a tela lê `code`/`state`, limpa a URL na hora e chama `/google/finish`. `state` é aleatório, vale 10 min, uso único, preso ao admin que iniciou. A pasta `VuumBora - Copias de seguranca` é reaproveitada se o app já a enxergar.

## Cópia
- Arquivo `vuumbora-<AAAAMMDDTHHMMSSZ>.vbk`: tar com `manifesto.json`, `banco.dump` (custom, sem dono, com privilégios), `documentos/` e `chaves.json`, em fluxo AES-256-GCM, cabeçalho autenticado `VBBKP` + versão + impressão digital + IV. Impressão = 8 hex do SHA-256 da chave.
- Antes de enviar: reabre com a chave e passa no `pg_restore --list`. Depois: confere o tamanho no Drive.
- Retenção só após sucesso, só nomes `vuumbora-*`, nunca apaga a mais nova.
- Conferência: baixa, abre, lista as tabelas. Não toca no banco. Automática 1x por semana.
- `scripts/backup/abrir-copia.mjs`: abre a cópia só com Node e a chave, sem o projeto.
- **Transição:** enquanto faltar algo em `missing` ou `enabled=false`, o serviço roda a rotina atual (`backup-postgres.sh`, variáveis de hoje) às 06:00 UTC, e grava a execução como `legacy`. O dia nunca fica sem cópia. Com `activated_at` preenchido e `enabled=false` (o dono desligou), não roda nenhuma.
- Documentos: pasta montada só leitura em `/documentos` (`DOCUMENTS_DIR`); ausente = `documents_available=false` e a cópia segue só com o banco, com aviso na tela.

## E-mails (trabalhador, a cada 10 min, ao `dono`)
Cópia falhou; conferência falhou; atrasado além de `alert_after_hours`; serviço sem sinal há 30 min; conta Google trocada ou desconectada; chave trocada. Um por ocorrência; atraso e sem sinal repetem no máximo a cada 24 h.

## Restaurar
Sem botão, de propósito. Passo a passo em `docs/backup-e-restauracao.md`.

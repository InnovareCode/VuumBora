/**
 * Privilégio mínimo do papel de runtime da API (migração 0017, revisão S1 rodada 2, I-3).
 *
 * Este arquivo roda o app conectado COMO `vuumbora_api` (ver helpers/runtime-role-env.ts).
 * Dois lados da mesma prova:
 *   - o que a API precisa continua funcionando (fluxos reais pela HTTP: admin, formulários
 *     públicos, identidade dos apps) — se a 0017 tirar privilégio demais, estes quebram;
 *   - o que a API NÃO deve poder fazer é recusado pelo banco (42501) — se a 0017 for
 *     removida, estes quebram. A matriz abaixo é o contrato: tabela nova sem linha aqui
 *     reprova o teste.
 */
import './helpers/auth-env.js';
import './helpers/runtime-role-env.js';
import './helpers/setup.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import { after, before, describe, test } from 'node:test';
import { env } from '../src/env.js';
import { prepararBanco } from '../src/migrate.js';
import { encryptSecret, parseEncryptionKey } from '../src/lib/secret-box.js';
import { base32Encode, hotp, totpStep } from '../src/lib/totp.js';
import { DEVICE, makeClient, PASSWORD, startIdentityApp, type Harness } from './helpers/identity-kit.js';
import { pool, send, shutdown } from './helpers/harness.js';
import { OWNER_DATABASE_URL } from './helpers/runtime-role-env.js';
import { ensureBaseline } from './helpers/legal-kit.js';

const owner = new pg.Pool({ connectionString: OWNER_DATABASE_URL, max: 2 });
const TOTP_SECRET = Buffer.alloc(20, 5);
const KEY = parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'));

/** O que a API pode ESCREVER em cada tabela do banco (SELECT existe em todas, exceto schema_migrations). */
const WRITES: Record<string, readonly ('INSERT' | 'UPDATE' | 'DELETE')[]> = {
  access_log: ['INSERT'],
  account_consents: ['INSERT'],
  account_credentials: ['INSERT', 'UPDATE'],
  account_email_codes: ['INSERT', 'UPDATE'],
  // 0059 (C1, login com Google): nasce (INSERT); só last_used_at muda, e só por COLUNA (ver teste dedicado
  // — has_table_privilege não vê GRANT por coluna, por isso UPDATE fica de fora daqui, igual a
  // dispatch_settings/ride_categories/risk_rules). Apagar é só delete_account_google_data() (SECURITY DEFINER).
  account_federated_identities: ['INSERT'],
  accounts: ['INSERT', 'UPDATE'],
  admin_audit_log: ['INSERT'],
  // 0023 (F07): a API passou a escrever o token de ativação do primeiro acesso e o de 2FA obrigatório — emitir
  // (INSERT) e invalidar o anterior ao reemitir (DELETE), mesma regra de `insertEnrollmentToken`.
  admin_enrollment_tokens: ['INSERT', 'UPDATE', 'DELETE'],
  admin_login_challenges: ['INSERT', 'DELETE'],
  admin_login_failures: ['INSERT', 'DELETE'],
  admin_recovery_codes: ['INSERT', 'UPDATE', 'DELETE'],
  admin_sessions: ['INSERT', 'UPDATE', 'DELETE'],
  admin_totp: ['INSERT', 'UPDATE', 'DELETE'],
  // 0023 (F07): gestão de usuários do painel (`/v1/admin/users/*`, só papel `dono`) — criar, desativar, reativar e
  // trocar papel. Nunca DELETE: ninguém é apagado, só desativado (`deactivated_at`). Ver a migração para a
  // compensação (CSRF + reautenticação por senha + nunca derruba o último dono ativo + auditoria).
  admin_users: ['INSERT', 'UPDATE'],
  // 0069 (backup): API e trabalhador só inserem (dedupe por kind+reference); nunca mudam, nunca apagam.
  backup_alerts: ['INSERT'],
  // 0069: catálogo do Drive — só o serviço (conta dona) escreve; a API só lê, paginado por data.
  backup_files: [],
  // 0069: conta Google conectada — só o serviço escreve; a API só lê (nunca abre o refresh_token).
  backup_google_connection: [],
  // 0069: nonce do OAuth — a API cria (INSERT cheio); só `used_at` muda, e só por COLUNA (ver teste
  // dedicado), por isso o UPDATE não aparece aqui (mesma razão de account_federated_identities, 0059).
  backup_oauth_states: ['INSERT'],
  // 0069: fila de pedidos — a API insere, mas só por COLUNA (ver teste dedicado): status/error_code/
  // result/started_at/finished_at ficam de fora, por isso `has_table_privilege` não vê INSERT aqui
  // (mesma razão de dispatch_settings/ride_categories/risk_rules). Nunca UPDATE: quem anda o ciclo de
  // vida é o serviço, como dono.
  backup_requests: [],
  // 0069: histórico de cópia/conferência — só o serviço escreve; a API só lê, paginado por data.
  backup_runs: [],
  // 0069: heartbeat/chave do serviço — NASCE sem chave; trocar public_key pela API tem de dar 42501.
  backup_service: [],
  // 0069: configuração do painel (dono) — singleton já semeado por esta migração; só UPDATE, nunca INSERT.
  backup_settings: ['UPDATE'],
  // 0026 (G1): pontos próprios da busca — a API só LÊ; quem muda é o operador.
  curated_places: [],
  // 0024 (D1): catálogo da lista de documentos e configuração do motorista — a API só LÊ; quem muda é o operador.
  cities: [],
  devices: ['INSERT', 'UPDATE'],
  // 0027 (C1): parâmetros de despacho por cidade — a API só LÊ; quem muda é o operador (sem deploy).
  dispatch_settings: [],
  document_rejection_reasons: [],
  document_requirement_versions: [],
  document_requirements: [],
  // 0043 (configuração editável, F2): singleton semeado VAZIO pela migração; o boot semeia por UPDATE (nunca INSERT).
  document_storage_settings: ['UPDATE'],
  document_types: [],
  // 0056 (L4 da fila LGPD): DELETE concedido SÓ para `POST /v1/admin/privacy/requests/:id/fulfil/deletion`
  // (dono + step-up + Idempotency-Key + auditoria) — a candidatura vinculada a um motorista continua
  // protegida pela FK (`drivers.application_id`), checada no serviço antes de tentar apagar.
  driver_applications: ['INSERT', 'UPDATE', 'DELETE'],
  // 0028 (C2): candidatura/opt-in por categoria modifier — nasce e muda de estado, nunca é apagada.
  driver_category_eligibility: ['INSERT', 'UPDATE'],
  // 0024 (D1): motorista, veículo e documento — a API cria e muda estado, nunca apaga (descarte é do operador).
  driver_documents: ['INSERT', 'UPDATE'],
  // 0065: selfie de conferência — a API pede, recebe e decide; nunca apaga a linha.
  driver_identity_checks: ['INSERT', 'UPDATE'],
  // 0028 (C2): estado online registrado (N12) — o gatilho de saída (SECURITY DEFINER) zera; a API nunca apaga.
  driver_online_state: ['INSERT', 'UPDATE'],
  // 0028 (C2): UPSERT de preferências (acceptsPets/acceptsFavorite).
  driver_preferences: ['INSERT', 'UPDATE'],
  // 0028 (C2): posição "agora" (UNLOGGED) — UPSERT a cada ping; apagar é só o gatilho de saída do motorista.
  driver_presence: ['INSERT', 'UPDATE'],
  // 0061 (resumo do dia): só o gatilho SECURITY DEFINER driver_online_state_track_periods abre/fecha; a API só LÊ.
  driver_presence_periods: [],
  driver_settings: [],
  drivers: ['INSERT', 'UPDATE'],
  email_settings: ['INSERT', 'UPDATE'],
  // 0026 (G1): cotação emitida só ENTRA (preço fechado; a purga e a exclusão de conta apagam por função do dono).
  fare_quotes: ['INSERT'],
  // 0026 (G1): valores da tarifa só entram (no rascunho); a versão a API cria e publica (o gatilho limita o UPDATE ao rascunho).
  fare_rule_rates: ['INSERT'],
  fare_rule_versions: ['INSERT', 'UPDATE'],
  // 0042 (configuração editável, F2): singleton semeado VAZIO pela migração; o boot semeia por UPDATE (nunca INSERT).
  geo_provider_settings: ['UPDATE'],
  // 0059 (C1, login com Google): nasce (nonce/ticket); só used_at muda, e só por COLUNA (mesma razão
  // acima). Apagar é só purge_google_challenges() (SECURITY DEFINER) ou delete_account_google_data().
  google_auth_challenges: ['INSERT'],
  // 0027 (C1): chave de idempotência — a API grava a resposta; nunca muda depois (replay é ler a linha).
  idempotency_keys: ['INSERT'],
  // 0027 (C1): fila de trabalhos — enfileira (INSERT) e reivindica/conclui/falha (UPDATE); nunca apaga.
  jobs: ['INSERT', 'UPDATE'],
  // Catálogo de versões dos Termos/Política (0021): a API só LÊ; quem publica é o operador (`npm run legal:publish`, credencial dona).
  legal_document_versions: [],
  login_attempts: ['INSERT'],
  // 0029 (C2): favorito do passageiro (UM por vez) — set()/clear() são INSERT/UPDATE/DELETE diretos da API.
  passenger_favorite_drivers: ['INSERT', 'UPDATE', 'DELETE'],
  // 0068: casa, trabalho e favoritos — a própria pessoa cria, altera e apaga.
  passenger_saved_places: ['INSERT', 'UPDATE', 'DELETE'],
  // 0041 (configuração editável, F3): gateway nasce quando o dono configura o provedor (INSERT) e muda por UPDATE.
  payment_gateway_configs: ['INSERT', 'UPDATE'],
  // 0041: roteamento Pix/cartão, singleton semeado pela migração — nunca INSERT.
  payment_settings: ['UPDATE'],
  // 0044 (configuração editável, F4): valor da comissão/cancelamento só entra (como fare_rule_rates); nunca UPDATE depois de publicado.
  platform_fee_rates: ['INSERT'],
  // 0044: versão nasce rascunho (INSERT) e publica por UPDATE (o gatilho limita ao rascunho, como fare_rule_versions).
  platform_fee_versions: ['INSERT', 'UPDATE'],
  // 0050 (L0, fila LGPD): sem DELETE; UPDATE só nos campos de ciclo de vida (GRANT por coluna, ver teste
  // dedicado abaixo) — requester_email, description, protocol, received_at, due_at,
  // deadline_days_applied e created_at ficam de fora da matriz (só a criação escreve; mudar depois é
  // escrubagem da L5, que roda como o dono).
  privacy_requests: ['INSERT'],
  // 0050: trilha append-only (LG8) — mesmo padrão de admin_audit_log/trip_events, só INSERT.
  privacy_request_events: ['INSERT'],
  // 0050: prazo por tipo — lista fechada semeada pela migração; só o parâmetro muda (GRANT por coluna).
  privacy_request_deadlines: [],
  // 0050: token de exportação de uso único — nasce por INSERT; só `used_at` muda (GRANT por coluna).
  privacy_export_tokens: ['INSERT'],
  // 0050: grafo da máquina de estados da fila LGPD — catálogo, só o operador muda (mesmo molde de
  // trip_status_transitions, 0027).
  privacy_request_transitions: [],
  // 0031 (M5-5): prazo de anonimização do endereço da corrida — dado do operador, a API só LÊ.
  privacy_retention_settings: [],
  // 0062 (M5, C13 — push remoto): nasce/muda por `upsert_push_device_token()` (SQL, SECURITY INVOKER —
  // conta com os MESMOS privilégios abaixo); apaga pela rota de logout, por `delete_account()` ou quando
  // o FCM diz "token inválido". Diferente de `account_federated_identities`/`google_auth_challenges`
  // (0059), não é trilha de auditoria: DELETE direto é intencional, sem função SECURITY DEFINER própria.
  push_device_tokens: ['INSERT', 'UPDATE', 'DELETE'],
  refresh_token_families: ['INSERT', 'UPDATE'],
  refresh_tokens: ['INSERT', 'UPDATE'],
  // 0026 (G1): categorias (liga/desliga) e área de serviço — a API só LÊ; quem muda é o operador.
  ride_categories: [],
  // 0051 (A1, antifraude): catálogo de regras semeado desligado — a API só muda parâmetro, e só por
  // COLUNA (ver teste dedicado); `has_table_privilege` não vê GRANT por coluna, por isso [] aqui, igual
  // a dispatch_settings/ride_categories/privacy_requests. Nunca INSERT/DELETE (regra nova é migração).
  risk_rules: [],
  // 0051: caso humano — nasce e muda de estado; nunca apaga. UPDATE é só por coluna (idem acima).
  risk_cases: ['INSERT'],
  // 0051: observação da regra — só entra; UPDATE restrito a case_id na coluna E no gatilho (defesa dupla).
  risk_signals: ['INSERT'],
  // 0051: contenção temporária — nasce por INSERT; só os três campos de liberação mudam, por coluna.
  risk_holds: ['INSERT'],
  schema_migrations: [],
  service_areas: [],
  // 0027 (C1): exclusão de despacho — nasce e não muda; quem apaga o PIN/tentativas é o gatilho SECURITY DEFINER.
  trip_dispatch_exclusions: ['INSERT'],
  // 0027 (C1): auditoria de transição, append-only (I7) — mesmo padrão de admin_audit_log.
  trip_events: ['INSERT'],
  // 0028 (C2): trilha amostrada da corrida — append-only; purga por idade é SECURITY DEFINER, não a API.
  trip_location_points: ['INSERT'],
  // 0027 (C1): oferta de despacho — I1/I2 pelos índices únicos parciais; a aplicação muda o status (aceite/recusa/expira).
  trip_offers: ['INSERT', 'UPDATE'],
  // 0027 (C1): tentativa de PIN — só acrescenta; apagada pelo gatilho junto com o código.
  trip_pickup_attempts: ['INSERT'],
  // 0027 (C1): PIN de embarque — nasce no pedido; apagado pelo gatilho SECURITY DEFINER (nunca pela API).
  trip_pickup_codes: ['INSERT'],
  // 0029 (C2): avaliação — append-only (gatilho bloqueia UPDATE/DELETE até para o dono).
  trip_ratings: ['INSERT'],
  // 0029 (C2): SOS — append-only, mesmo desenho de trip_events.
  // 0067: marcar como lida é UPDATE só da coluna read_at; quem apaga é o fim da corrida (gatilho SECURITY DEFINER).
  trip_messages: ['INSERT'],
  trip_safety_alerts: ['INSERT'],
  // 0029 (C2): link de corrida compartilhada — imutável (share() repetido relê via UNIQUE(trip_id)).
  trip_share_links: ['INSERT'],
  // 0027 (C1): o grafo de transição (I6) — catálogo, só o operador muda.
  trip_status_transitions: [],
  // 0027 (C1): a corrida — a API nunca apaga (trilha fiscal/auditoria; terminal é status, não DELETE).
  trips: ['INSERT', 'UPDATE'],
  vehicles: ['INSERT', 'UPDATE'],
  // 0056 (L4 da fila LGPD): mesma razão de driver_applications acima — DELETE só pelo fulfil/deletion do painel.
  waitlist_signups: ['INSERT', 'DELETE'],
};

let h: Harness;

before(async () => {
  // Migra como DONO (o papel da API não faz DDL); depois o app conecta como `vuumbora_api`.
  await prepararBanco({ databaseUrl: OWNER_DATABASE_URL, pool: owner, log: () => undefined });
  // O cadastro exige versão publicada (0021): catálogo baseline, publicado com a credencial dona.
  await ensureBaseline(owner);
  h = await startIdentityApp();
});
after(async () => {
  await h.t.app.close();
  await shutdown();
  await owner.end();
});

describe('matriz de privilégios do papel vuumbora_api', () => {
  test('cada tabela do banco tem exatamente os privilégios da matriz (e toda tabela está na matriz)', async () => {
    const tables = await owner.query<{ relname: string; s: boolean; i: boolean; u: boolean; d: boolean; t: boolean }>(
      `SELECT c.relname,
              has_table_privilege('vuumbora_api', c.oid, 'SELECT') AS s,
              has_table_privilege('vuumbora_api', c.oid, 'INSERT') AS i,
              has_table_privilege('vuumbora_api', c.oid, 'UPDATE') AS u,
              has_table_privilege('vuumbora_api', c.oid, 'DELETE') AS d,
              has_table_privilege('vuumbora_api', c.oid, 'TRUNCATE') AS t
         FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' ORDER BY 1`,
    );
    assert.deepEqual(tables.rows.map((r) => r.relname).sort(), Object.keys(WRITES).sort(), 'tabela nova precisa entrar na matriz (e fazer o próprio REVOKE)');
    for (const row of tables.rows) {
      const allowed = WRITES[row.relname]!;
      assert.equal(row.i, allowed.includes('INSERT'), `${row.relname}: INSERT`);
      assert.equal(row.u, allowed.includes('UPDATE'), `${row.relname}: UPDATE`);
      assert.equal(row.d, allowed.includes('DELETE'), `${row.relname}: DELETE`);
      assert.equal(row.t, false, `${row.relname}: TRUNCATE`);
      assert.equal(row.s, row.relname !== 'schema_migrations', `${row.relname}: SELECT`);
    }
  });

  // A matriz acima só olha `relkind = 'r'` (tabelas): a view e a função da 0021 têm asserção própria.
  test('0021: a view legal_current_versions é só leitura e a função legal_pending_for_account só executa para o papel da API', async () => {
    const view = await owner.query<{ s: boolean; i: boolean; u: boolean; d: boolean; t: boolean; kind: string }>(
      `SELECT c.relkind AS kind,
              has_table_privilege('vuumbora_api', c.oid, 'SELECT') AS s,
              has_table_privilege('vuumbora_api', c.oid, 'INSERT') AS i,
              has_table_privilege('vuumbora_api', c.oid, 'UPDATE') AS u,
              has_table_privilege('vuumbora_api', c.oid, 'DELETE') AS d,
              has_table_privilege('vuumbora_api', c.oid, 'TRUNCATE') AS t
         FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'legal_current_versions'`,
    );
    assert.deepEqual(view.rows, [{ kind: 'v', s: true, i: false, u: false, d: false, t: false }], 'a view existe e a API só lê');
    const fn = await owner.query<{ api: boolean; pub: boolean }>(
      `SELECT has_function_privilege('vuumbora_api', 'legal_pending_for_account(uuid)', 'EXECUTE') AS api,
              has_function_privilege('public', 'legal_pending_for_account(uuid)', 'EXECUTE') AS pub`,
    );
    assert.deepEqual(fn.rows[0], { api: true, pub: false }, 'EXECUTE só para o papel da API');
    // E funcionam de verdade COM o papel restrito (leitura do catálogo e da pendência).
    assert.ok((await pool.query('SELECT 1 FROM legal_current_versions LIMIT 1')).rowCount === 1, 'a API lê a view');
    assert.equal((await pool.query('SELECT * FROM legal_pending_for_account(gen_random_uuid())')).rowCount, 0);
  });

  test('0024: a view current_document_requirements é só leitura e as funções do motorista só executam para o papel da API', async () => {
    const view = await owner.query<{ s: boolean; i: boolean; u: boolean; d: boolean; t: boolean }>(
      `SELECT has_table_privilege('vuumbora_api', 'current_document_requirements', 'SELECT') AS s,
              has_table_privilege('vuumbora_api', 'current_document_requirements', 'INSERT') AS i,
              has_table_privilege('vuumbora_api', 'current_document_requirements', 'UPDATE') AS u,
              has_table_privilege('vuumbora_api', 'current_document_requirements', 'DELETE') AS d,
              has_table_privilege('vuumbora_api', 'current_document_requirements', 'TRUNCATE') AS t`,
    );
    assert.deepEqual(view.rows[0], { s: true, i: false, u: false, d: false, t: false });
    for (const fn of ['driver_approval_blockers(uuid)', 'link_driver_application(uuid, text)']) {
      const grants = await owner.query<{ api: boolean; pub: boolean }>(
        `SELECT has_function_privilege('vuumbora_api', $1, 'EXECUTE') AS api, has_function_privilege('public', $1, 'EXECUTE') AS pub`,
        [fn],
      );
      assert.deepEqual(grants.rows[0], { api: true, pub: false }, `${fn}: EXECUTE só para o papel da API`);
    }
    assert.ok((await pool.query('SELECT 1 FROM current_document_requirements LIMIT 1')).rowCount === 1, 'a API lê a lista vigente');
    assert.deepEqual((await pool.query('SELECT blocker FROM driver_approval_blockers(gen_random_uuid())')).rows, [{ blocker: 'driver_not_found' }]);
  });

  test('0025: driver_availability_blockers (ficar online) só executa para o papel da API, e funciona com ele', async () => {
    const grants = await owner.query<{ api: boolean; pub: boolean }>(
      `SELECT has_function_privilege('vuumbora_api', 'driver_availability_blockers(uuid)', 'EXECUTE') AS api,
              has_function_privilege('public', 'driver_availability_blockers(uuid)', 'EXECUTE') AS pub`,
    );
    assert.deepEqual(grants.rows[0], { api: true, pub: false }, 'EXECUTE só para o papel da API');
    assert.deepEqual((await pool.query('SELECT blocker FROM driver_availability_blockers(gen_random_uuid())')).rows, [{ blocker: 'driver_not_found' }]);
  });

  test('0026: as views de tarifa são só leitura e as funções de tarifa/cotação só executam para o papel da API (e funcionam com ele)', async () => {
    for (const view of ['fare_rule_version_periods', 'current_fare_rules']) {
      const v = await owner.query<{ kind: string; s: boolean; i: boolean; u: boolean; d: boolean; t: boolean }>(
        `SELECT c.relkind AS kind,
                has_table_privilege('vuumbora_api', c.oid, 'SELECT') AS s,
                has_table_privilege('vuumbora_api', c.oid, 'INSERT') AS i,
                has_table_privilege('vuumbora_api', c.oid, 'UPDATE') AS u,
                has_table_privilege('vuumbora_api', c.oid, 'DELETE') AS d,
                has_table_privilege('vuumbora_api', c.oid, 'TRUNCATE') AS t
           FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = $1`,
        [view],
      );
      assert.deepEqual(v.rows, [{ kind: 'v', s: true, i: false, u: false, d: false, t: false }], `${view}: a API só lê`);
    }
    for (const fn of ['current_fare_rule_version(text)', 'purge_fare_quotes(integer)']) {
      const grants = await owner.query<{ api: boolean; pub: boolean }>(
        `SELECT has_function_privilege('vuumbora_api', $1, 'EXECUTE') AS api, has_function_privilege('public', $1, 'EXECUTE') AS pub`,
        [fn],
      );
      assert.deepEqual(grants.rows[0], { api: true, pub: false }, `${fn}: EXECUTE só para o papel da API`);
    }
    const current = (await pool.query<{ id: string | null }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;
    assert.ok(current, 'a API acha a tarifa vigente');
    assert.ok((await pool.query(`SELECT 1 FROM current_fare_rules WHERE version_id = $1`, [current])).rowCount! >= 2, 'a API lê os valores vigentes');
    assert.ok((await pool.query(`SELECT 1 FROM fare_rule_version_periods LIMIT 1`)).rowCount === 1, 'a API lê o histórico');
    assert.equal(typeof (await pool.query<{ n: number }>('SELECT purge_fare_quotes(1) AS n')).rows[0]!.n, 'number', 'a API roda a purga');
  });

  test('0044: as views de comissão/cancelamento são só leitura, current_platform_fee_version só executa para o papel da API, e o ciclo rascunho→publicação funciona com ele (author role por gatilho, imutabilidade depois de publicar)', async () => {
    for (const view of ['platform_fee_version_periods', 'current_platform_fees']) {
      const v = await owner.query<{ kind: string; s: boolean; i: boolean; u: boolean; d: boolean; t: boolean }>(
        `SELECT c.relkind AS kind,
                has_table_privilege('vuumbora_api', c.oid, 'SELECT') AS s,
                has_table_privilege('vuumbora_api', c.oid, 'INSERT') AS i,
                has_table_privilege('vuumbora_api', c.oid, 'UPDATE') AS u,
                has_table_privilege('vuumbora_api', c.oid, 'DELETE') AS d,
                has_table_privilege('vuumbora_api', c.oid, 'TRUNCATE') AS t
           FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = $1`,
        [view],
      );
      assert.deepEqual(v.rows, [{ kind: 'v', s: true, i: false, u: false, d: false, t: false }], `${view}: a API só lê`);
    }
    const grants = await owner.query<{ api: boolean; pub: boolean }>(
      `SELECT has_function_privilege('vuumbora_api', 'current_platform_fee_version(text)', 'EXECUTE') AS api,
              has_function_privilege('public', 'current_platform_fee_version(text)', 'EXECUTE') AS pub`,
    );
    assert.deepEqual(grants.rows[0], { api: true, pub: false }, 'EXECUTE só para o papel da API');

    const ownerAdmin = await owner.query<{ id: string }>(
      `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Dono Comissão', $1, 'x', 'dono') RETURNING id`,
      [`dono-platform-fee-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );
    const staffAdmin = await owner.query<{ id: string }>(
      `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Operação Comissão', $1, 'x', 'operacao') RETURNING id`,
      [`operacao-platform-fee-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );

    await assert.rejects(
      pool.query(`INSERT INTO platform_fee_versions (city_code, created_by) VALUES ('natal', $1)`, [staffAdmin.rows[0]!.id]),
      (err: { code?: string }) => err.code === '42501',
      'só o dono (acesso ativo) cria/publica comissão, mesmo com INSERT liberado na tabela',
    );

    const draft = await pool.query<{ id: string }>(
      `INSERT INTO platform_fee_versions (city_code, created_by, note) VALUES ('natal', $1, 'teste runtime-role') RETURNING id`,
      [ownerAdmin.rows[0]!.id],
    );
    const versionId = draft.rows[0]!.id;
    await pool.query(
      `INSERT INTO platform_fee_rates (version_id, category_slug, commission_bp, cancellation_fee_cents) VALUES ($1, 'vuumbora', 2000, 500)`,
      [versionId],
    );
    await pool.query(`UPDATE platform_fee_versions SET valid_from = now() WHERE id = $1`, [versionId]);

    const current = (await pool.query<{ id: string | null }>(`SELECT current_platform_fee_version('natal') AS id`)).rows[0]!.id;
    assert.equal(current, versionId, 'a API acha a versão vigente que acabou de publicar');
    assert.ok((await pool.query(`SELECT 1 FROM current_platform_fees WHERE version_id = $1`, [versionId])).rowCount === 1, 'a API lê o valor vigente');
    assert.ok((await pool.query(`SELECT 1 FROM platform_fee_version_periods WHERE id = $1`, [versionId])).rowCount === 1, 'a API lê o histórico');

    await assert.rejects(
      pool.query(`UPDATE platform_fee_versions SET note = 'adulterado' WHERE id = $1`, [versionId]),
      (err: { code?: string }) => err.code === '42501',
      'versão publicada é imutável, mesmo com UPDATE liberado na tabela',
    );
    await assert.rejects(
      pool.query(`DELETE FROM platform_fee_versions WHERE id = $1`, [versionId]),
      (err: { code?: string }) => err.code === '42501',
    );

    // limpeza: desliga o gatilho de imutabilidade só para desfazer o dado deste teste (como a credencial dona).
    await owner.query(`ALTER TABLE platform_fee_rates DISABLE TRIGGER platform_fee_rates_guard`);
    await owner.query(`ALTER TABLE platform_fee_versions DISABLE TRIGGER platform_fee_versions_guard`);
    await owner.query(`DELETE FROM platform_fee_rates WHERE version_id = $1`, [versionId]);
    await owner.query(`DELETE FROM platform_fee_versions WHERE id = $1`, [versionId]);
    await owner.query(`ALTER TABLE platform_fee_rates ENABLE TRIGGER platform_fee_rates_guard`);
    await owner.query(`ALTER TABLE platform_fee_versions ENABLE TRIGGER platform_fee_versions_guard`);
  });

  test('0027: purge_idempotency_keys só executa para o papel da API, e funciona com ele', async () => {
    const grants = await owner.query<{ api: boolean; pub: boolean }>(
      `SELECT has_function_privilege('vuumbora_api', 'purge_idempotency_keys(integer)', 'EXECUTE') AS api,
              has_function_privilege('public', 'purge_idempotency_keys(integer)', 'EXECUTE') AS pub`,
    );
    assert.deepEqual(grants.rows[0], { api: true, pub: false }, 'EXECUTE só para o papel da API');
    assert.equal(typeof (await pool.query<{ n: number }>('SELECT purge_idempotency_keys(1) AS n')).rows[0]!.n, 'number', 'a API roda a purga');
  });

  test('0039/0040: as colunas liberadas por GRANT funcionam de verdade com o papel restrito (não só "não dá erro de permissão")', async () => {
    const before = await pool.query<{ candidate_limit: number; config_version: string }>(
      `SELECT candidate_limit, config_version FROM dispatch_settings WHERE city_code = 'natal'`,
    );
    // 290 (não 300, o DEFAULT): precisa ser diferente do valor de repouso para provar que a escrita
    // aconteceu, mas dentro de 60-300 (0046 apertou a faixa — ver dispatch_settings_quote_ttl_seconds_range).
    await pool.query(`UPDATE dispatch_settings SET candidate_limit = 11, quote_ttl_seconds = 290 WHERE city_code = 'natal'`);
    const after = await pool.query<{ candidate_limit: number; quote_ttl_seconds: number; config_version: string }>(
      `SELECT candidate_limit, quote_ttl_seconds, config_version FROM dispatch_settings WHERE city_code = 'natal'`,
    );
    assert.equal(after.rows[0]!.candidate_limit, 11);
    assert.equal(after.rows[0]!.quote_ttl_seconds, 290);
    assert.ok(BigInt(after.rows[0]!.config_version) > BigInt(before.rows[0]!.config_version), 'config_version sobe mesmo sem GRANT nela (é o gatilho, não a API, que muda)');
    // CHECK continua valendo mesmo com a coluna liberada (o pior valor possível é limitado pelo banco).
    await assert.rejects(
      pool.query(`UPDATE dispatch_settings SET candidate_limit = 999 WHERE city_code = 'natal'`),
      (err: { code?: string }) => err.code === '23514',
    );
    // 0046: a faixa de quote_ttl_seconds apertou para 60-300 — 310 (dentro do 60-900 antigo) agora recusa.
    // Sem este CHECK, um valor assim grava sem erro e só quebra depois, com 500, na próxima POST /v1/quotes
    // da cidade (fare_quotes_ttl, 0026, exige expires_at <= created_at + 305s).
    await assert.rejects(
      pool.query(`UPDATE dispatch_settings SET quote_ttl_seconds = 310 WHERE city_code = 'natal'`),
      (err: { code?: string }) => err.code === '23514',
    );
    await pool.query(`UPDATE dispatch_settings SET candidate_limit = $1, quote_ttl_seconds = $2 WHERE city_code = 'natal'`, [before.rows[0]!.candidate_limit, 300]);

    await pool.query(`UPDATE ride_categories SET sort_order = 11 WHERE slug = 'vuumbora'`);
    assert.equal((await pool.query(`SELECT sort_order FROM ride_categories WHERE slug = 'vuumbora'`)).rows[0]!.sort_order, 11);
    await pool.query(`UPDATE ride_categories SET sort_order = 10 WHERE slug = 'vuumbora'`);
  });

  test('0041/0042/0043: gateway de pagamento, Mapbox e armazenamento de documentos funcionam de verdade com o papel restrito', async () => {
    const provider = `TESTE_${randomUUID().slice(0, 8).toUpperCase()}`;
    await pool.query(`INSERT INTO payment_gateway_configs (provider, test_public_key) VALUES ($1, 'TEST-123')`, [provider]);
    await pool.query(`UPDATE payment_gateway_configs SET statement_descriptor = 'VUUMBORA' WHERE provider = $1`, [provider]);
    assert.equal((await pool.query(`SELECT statement_descriptor FROM payment_gateway_configs WHERE provider = $1`, [provider])).rows[0]!.statement_descriptor, 'VUUMBORA');
    await assert.rejects(pool.query(`DELETE FROM payment_gateway_configs WHERE provider = $1`, [provider]), (err: { code?: string }) => err.code === '42501');
    await owner.query(`DELETE FROM payment_gateway_configs WHERE provider = $1`, [provider]);

    await pool.query(`UPDATE payment_settings SET pix_provider = 'MERCADO_PAGO' WHERE id = 1`);
    assert.equal((await pool.query(`SELECT pix_provider FROM payment_settings WHERE id = 1`)).rows[0]!.pix_provider, 'MERCADO_PAGO');
    await pool.query(`UPDATE payment_settings SET pix_provider = 'NONE' WHERE id = 1`);

    await pool.query(`UPDATE geo_provider_settings SET timeout_ms = 6000, seeded_from_env_at = now() WHERE id = 1`);
    assert.equal((await pool.query(`SELECT timeout_ms FROM geo_provider_settings WHERE id = 1`)).rows[0]!.timeout_ms, 6000);
    await pool.query(`UPDATE geo_provider_settings SET timeout_ms = 5000, seeded_from_env_at = NULL WHERE id = 1`);

    await pool.query(`UPDATE document_storage_settings SET bucket = 'vuumbora-docs-teste' WHERE id = 1`);
    assert.equal((await pool.query(`SELECT bucket FROM document_storage_settings WHERE id = 1`)).rows[0]!.bucket, 'vuumbora-docs-teste');
    await pool.query(`UPDATE document_storage_settings SET bucket = NULL WHERE id = 1`);
  });

  test('0050 (L0, fila LGPD): criar pedido, andar o estado, acrescentar trilha e marcar token usado funcionam de verdade com o papel restrito', async () => {
    const protocol = `LGPD-2026-${Date.now()}`;
    const created = await pool.query<{ id: string }>(
      `INSERT INTO privacy_requests (protocol, type, channel, subject_kind, received_at, due_at, deadline_days_applied)
       VALUES ($1, 'access', 'email', 'unidentified', now(), now() + interval '15 days', 15) RETURNING id`,
      [protocol],
    );
    const requestId = created.rows[0]!.id;

    await pool.query(`UPDATE privacy_requests SET status = 'identity_pending' WHERE id = $1`, [requestId]);
    assert.equal((await pool.query(`SELECT status FROM privacy_requests WHERE id = $1`, [requestId])).rows[0]!.status, 'identity_pending');
    // Transição fora do grafo: recusada pelo gatilho mesmo com a coluna liberada.
    await assert.rejects(
      pool.query(`UPDATE privacy_requests SET status = 'fulfilled' WHERE id = $1`, [requestId]),
      (err: { code?: string }) => err.code === '23514',
    );

    await pool.query(`INSERT INTO privacy_request_events (request_id, kind, actor) VALUES ($1, 'identity_code_sent', 'system')`, [requestId]);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM privacy_request_events WHERE request_id = $1`, [requestId])).rows[0]!.n, 1);

    const token = await pool.query<{ id: string }>(
      `INSERT INTO privacy_export_tokens (request_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '7 days') RETURNING id`,
      [requestId, randomUUID().replace(/-/g, '').padEnd(64, '0')],
    );
    await pool.query(`UPDATE privacy_export_tokens SET used_at = now() WHERE id = $1`, [token.rows[0]!.id]);
    assert.ok((await pool.query(`SELECT used_at FROM privacy_export_tokens WHERE id = $1`, [token.rows[0]!.id])).rows[0]!.used_at);

    await pool.query(`UPDATE privacy_request_deadlines SET days = 20 WHERE type = 'access'`);
    assert.equal((await pool.query(`SELECT days FROM privacy_request_deadlines WHERE type = 'access'`)).rows[0]!.days, 20);
    await pool.query(`UPDATE privacy_request_deadlines SET days = 15 WHERE type = 'access'`);

    await owner.query(`DELETE FROM privacy_requests WHERE id = $1`, [requestId]);
  });

  test('0069 (backup): a API pede (queued, sem resultado); nascer com status/result por fora da coluna liberada dá 42501; settings/oauth/alerts funcionam com o papel restrito', async () => {
    const admin = await owner.query<{ id: string }>(
      `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Dono Backup', $1, 'x', 'dono') RETURNING id`,
      [`dono-backup-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );
    const adminId = admin.rows[0]!.id;

    // Pedido normal: nasce queued, sem tocar nas colunas do serviço.
    const created = await pool.query<{ id: string; status: string }>(
      `INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1) RETURNING id, status`,
      [adminId],
    );
    assert.equal(created.rows[0]!.status, 'queued');
    const requestId = created.rows[0]!.id;

    // Segundo pedido do MESMO kind aberto é recusado (índice único parcial, um aberto por kind).
    await assert.rejects(
      pool.query(`INSERT INTO backup_requests (kind, requested_by) VALUES ('run', $1)`, [adminId]),
      (err: { code?: string }) => err.code === '23505',
    );

    // Tentar nascer já "done" ou com resultado — coluna sem GRANT, 42501 (não confiança no código da rota).
    await assert.rejects(
      pool.query(`INSERT INTO backup_requests (kind, requested_by, status) VALUES ('verify', $1, 'done')`, [adminId]),
      (err: { code?: string }) => err.code === '42501',
    );
    await assert.rejects(
      pool.query(`INSERT INTO backup_requests (kind, requested_by, result) VALUES ('verify', $1, '{}'::jsonb)`, [adminId]),
      (err: { code?: string }) => err.code === '42501',
    );

    // O serviço (conta dona) anda o ciclo de vida; a API só LÊ o resultado.
    await owner.query(
      `UPDATE backup_requests SET status = 'running', started_at = clock_timestamp() WHERE id = $1`,
      [requestId],
    );
    await owner.query(
      `UPDATE backup_requests SET status = 'done', finished_at = clock_timestamp(), result = '{"ok":true}'::jsonb WHERE id = $1`,
      [requestId],
    );
    assert.equal((await pool.query(`SELECT status FROM backup_requests WHERE id = $1`, [requestId])).rows[0]!.status, 'done');

    // backup_settings: a API liga o agendamento (UPDATE cheio, singleton já semeado).
    await pool.query(`UPDATE backup_settings SET enabled = true, hour_local = 4, updated_by = $1 WHERE id = 1`, [adminId]);
    assert.equal((await pool.query(`SELECT hour_local FROM backup_settings WHERE id = 1`)).rows[0]!.hour_local, 4);
    await pool.query(`UPDATE backup_settings SET enabled = false, hour_local = 3, updated_by = NULL WHERE id = 1`);

    // backup_oauth_states: a API cria o nonce e marca o uso.
    const state = await pool.query<{ id: string }>(
      `INSERT INTO backup_oauth_states (nonce_hash, admin_id, expires_at) VALUES ($1, $2, now() + interval '10 minutes') RETURNING id`,
      [randomUUID().replace(/-/g, '').padEnd(64, '0'), adminId],
    );
    await pool.query(`UPDATE backup_oauth_states SET used_at = now() WHERE id = $1`, [state.rows[0]!.id]);
    assert.ok((await pool.query(`SELECT used_at FROM backup_oauth_states WHERE id = $1`, [state.rows[0]!.id])).rows[0]!.used_at);

    // backup_alerts: a API insere; repetir o mesmo (kind, reference) é recusado pela UNIQUE, não pelo privilégio.
    await pool.query(`INSERT INTO backup_alerts (kind, reference) VALUES ('service_down', $1)`, [requestId]);
    await assert.rejects(
      pool.query(`INSERT INTO backup_alerts (kind, reference) VALUES ('service_down', $1)`, [requestId]),
      (err: { code?: string }) => err.code === '23505',
    );

    await owner.query(`DELETE FROM backup_alerts WHERE reference = $1`, [requestId]);
    await owner.query(`DELETE FROM backup_oauth_states WHERE id = $1`, [state.rows[0]!.id]);
    await owner.query(`DELETE FROM backup_requests WHERE id = $1`, [requestId]);
  });

  test('0051 (A1, antifraude): seed das 14 regras fica DESLIGADA e sem limiar (R2); abrir caso, gravar sinal e abrir/liberar contenção funcionam de verdade com o papel restrito', async () => {
    const seeded = await pool.query<{ enabled: boolean; action: string; threshold: number | null; window_hours: number | null; hold_hours: number | null }>(
      `SELECT enabled, action, threshold, window_hours, hold_hours FROM risk_rules`,
    );
    assert.equal(seeded.rowCount, 14, 'as 14 regras do §A1 estão semeadas');
    for (const r of seeded.rows) {
      assert.equal(r.enabled, false, 'nenhuma regra nasce ligada (§0 item 3)');
      assert.notEqual(r.action, 'hold', 'nenhuma regra nasce com contenção automática (§A2: "hold: nenhuma")');
      assert.equal(r.threshold, null, 'nenhum limiar no repositório (R2)');
      assert.equal(r.window_hours, null, 'nenhuma janela no repositório (R2)');
      assert.equal(r.hold_hours, null, 'nenhuma duração de contenção no repositório (R2)');
    }

    // O dono liga uma regra pelo painel (GRANT por coluna funciona de verdade) — e desfaz, porque
    // risk_rules é catálogo compartilhado por toda a suíte.
    const donoAdmin = await owner.query<{ id: string }>(
      `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Dono Risco', $1, 'x', 'dono') RETURNING id`,
      [`dono-risco-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );
    const before = await pool.query<{ config_version: number }>(
      `SELECT config_version::int AS config_version FROM risk_rules WHERE code = 'DRV_SAFETY_ALERTS'`,
    );
    try {
      await pool.query(
        `UPDATE risk_rules SET enabled = true, threshold = 5, window_hours = 24, updated_by = $1 WHERE code = 'DRV_SAFETY_ALERTS'`,
        [donoAdmin.rows[0]!.id],
      );
      const afterEnable = await pool.query<{ enabled: boolean; threshold: number; config_version: number }>(
        `SELECT enabled, threshold, config_version::int AS config_version FROM risk_rules WHERE code = 'DRV_SAFETY_ALERTS'`,
      );
      assert.deepEqual(
        afterEnable.rows[0],
        { enabled: true, threshold: 5, config_version: before.rows[0]!.config_version + 1 },
        'config_version sobe pelo gatilho (+1), não pelo cliente',
      );
    } finally {
      // risk_rules é catálogo compartilhado por toda a suíte (banco de teste é PERSISTENTE entre
      // execuções) — o finally garante a reversão mesmo se a asserção acima falhar.
      await owner.query(`UPDATE risk_rules SET enabled = false, threshold = NULL, window_hours = NULL, updated_by = NULL WHERE code = 'DRV_SAFETY_ALERTS'`);
      await owner.query(`DELETE FROM admin_users WHERE id = $1`, [donoAdmin.rows[0]!.id]);
    }

    const account = await owner.query<{ id: string }>(
      `INSERT INTO accounts (account_type, email, full_name, birth_date, phone, status)
       VALUES ('passenger', $1, 'Sujeito Risco', '1990-01-01', '+5584988887777', 'active') RETURNING id`,
      [`risco-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );
    const subjectId = account.rows[0]!.id;
    const operacaoAdmin = await owner.query<{ id: string }>(
      `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Operação Risco', $1, 'x', 'operacao') RETURNING id`,
      [`operacao-risco-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );
    const operacaoAdminId = operacaoAdmin.rows[0]!.id;

    const createdCase = await pool.query<{ id: string }>(
      `INSERT INTO risk_cases (subject_account_id, subject_kind) VALUES ($1, 'passenger') RETURNING id`,
      [subjectId],
    );
    const caseId = createdCase.rows[0]!.id;

    const windowStart = new Date('2026-01-01T00:00:00Z');
    const signal = await pool.query<{ id: string }>(
      `INSERT INTO risk_signals (rule_code, subject_account_id, window_start, window_end, observed_value, threshold_applied)
       VALUES ('PAX_CANCEL_AFTER_ACCEPT', $1, $2::timestamptz, $2::timestamptz + interval '1 hour', 5, 3) RETURNING id`,
      [subjectId, windowStart],
    );
    await pool.query(`UPDATE risk_signals SET case_id = $1 WHERE id = $2`, [caseId, signal.rows[0]!.id]);
    assert.equal((await pool.query(`SELECT case_id FROM risk_signals WHERE id = $1`, [signal.rows[0]!.id])).rows[0]!.case_id, caseId);

    // AF1: a mesma janela, para o mesmo sujeito e regra, não duplica (varredura repetida é idempotente).
    await assert.rejects(
      pool.query(
        `INSERT INTO risk_signals (rule_code, subject_account_id, window_start, window_end, observed_value, threshold_applied)
         VALUES ('PAX_CANCEL_AFTER_ACCEPT', $1, $2::timestamptz, $2::timestamptz + interval '1 hour', 9, 3)`,
        [subjectId, windowStart],
      ),
      (err: { code?: string; constraint?: string }) => err.code === '23505' && err.constraint === 'risk_signals_window_unique',
    );

    const hold = await pool.query<{ id: string }>(
      `INSERT INTO risk_holds (case_id, subject_account_id, kind, rule_code, starts_at, expires_at)
       VALUES ($1, $2, 'no_new_trips', 'PAX_CANCEL_AFTER_ACCEPT', now(), now() + interval '2 days') RETURNING id`,
      [caseId, subjectId],
    );
    await pool.query(
      `UPDATE risk_holds SET released_at = now(), released_by = NULL, release_reason = 'expired' WHERE id = $1`,
      [hold.rows[0]!.id],
    );
    assert.equal((await pool.query(`SELECT release_reason FROM risk_holds WHERE id = $1`, [hold.rows[0]!.id])).rows[0]!.release_reason, 'expired');

    await pool.query(
      `UPDATE risk_cases SET status = 'resolved', resolved_at = now(), resolved_by = $1, resolution = 'dismissed', resolution_note = 'Falso positivo confirmado.' WHERE id = $2`,
      [operacaoAdminId, caseId],
    );
    assert.equal((await pool.query(`SELECT status FROM risk_cases WHERE id = $1`, [caseId])).rows[0]!.status, 'resolved');

    await owner.query(`DELETE FROM risk_holds WHERE case_id = $1`, [caseId]);
    await owner.query(`DELETE FROM risk_signals WHERE case_id = $1`, [caseId]);
    await owner.query(`DELETE FROM risk_cases WHERE id = $1`, [caseId]);
    await owner.query(`DELETE FROM accounts WHERE id = $1`, [subjectId]);
    await owner.query(`DELETE FROM admin_users WHERE id = $1`, [operacaoAdminId]);
  });

  test('0051: risk_holds — o teto de 7 dias é CHECK (nome da constraint, não só o SQLSTATE) e nenhuma contenção nasce sem caso', async () => {
    const account = await owner.query<{ id: string }>(
      `INSERT INTO accounts (account_type, email, full_name, birth_date, phone, status)
       VALUES ('passenger', $1, 'Sujeito Teto', '1990-01-01', '+5584988887766', 'active') RETURNING id`,
      [`risco-teto-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`],
    );
    const subjectId = account.rows[0]!.id;
    const createdCase = await pool.query<{ id: string }>(
      `INSERT INTO risk_cases (subject_account_id, subject_kind) VALUES ($1, 'passenger') RETURNING id`,
      [subjectId],
    );
    const caseId = createdCase.rows[0]!.id;

    // Acima do teto: a constraint certa dispara (não qualquer 23514 — poderia ser outra regra coincidindo
    // no mesmo SQLSTATE, lição já registrada nesta squad).
    await assert.rejects(
      pool.query(
        `INSERT INTO risk_holds (case_id, subject_account_id, kind, rule_code, starts_at, expires_at)
         VALUES ($1, $2, 'no_new_trips', 'PAX_CANCEL_AFTER_ACCEPT', now(), now() + interval '7 days' + interval '1 second')`,
        [caseId, subjectId],
      ),
      (err: { code?: string; constraint?: string }) => err.code === '23514' && err.constraint === 'risk_holds_expires_at_max_7_days',
    );
    // Exatamente no teto: aceito.
    const atCap = await pool.query<{ id: string }>(
      `INSERT INTO risk_holds (case_id, subject_account_id, kind, rule_code, starts_at, expires_at)
       VALUES ($1, $2, 'no_new_trips', 'PAX_CANCEL_AFTER_ACCEPT', now(), now() + interval '7 days') RETURNING id`,
      [caseId, subjectId],
    );
    assert.ok(atCap.rows[0]!.id);

    // Sem caso: estruturalmente impossível (NOT NULL), não só convenção do serviço.
    await assert.rejects(
      pool.query(
        `INSERT INTO risk_holds (case_id, subject_account_id, kind, rule_code, starts_at, expires_at)
         VALUES (NULL, $1, 'no_new_trips', 'PAX_CANCEL_AFTER_ACCEPT', now(), now() + interval '1 day')`,
        [subjectId],
      ),
      (err: { code?: string }) => err.code === '23502',
    );

    // Liberação humana sem autor: recusada pelo nome certo (released_by obrigatório fora de 'expired').
    await assert.rejects(
      pool.query(`UPDATE risk_holds SET released_at = now(), released_by = NULL, release_reason = 'cleared' WHERE id = $1`, [atCap.rows[0]!.id]),
      (err: { code?: string; constraint?: string }) => err.code === '23514' && err.constraint === 'risk_holds_release_author_required',
    );

    await owner.query(`DELETE FROM risk_holds WHERE case_id = $1`, [caseId]);
    await owner.query(`DELETE FROM risk_cases WHERE id = $1`, [caseId]);
    await owner.query(`DELETE FROM accounts WHERE id = $1`, [subjectId]);
  });

  test('a conexão do app é de fato o papel restrito', async () => {
    const who = await pool.query('SELECT current_user AS u');
    assert.equal(who.rows[0].u, 'vuumbora_api');
  });

  test('o que a API não escreve é recusado pelo banco com 42501 (criar administrador, token de ativação, apagar contas...)', async () => {
    const denied = async (sql: string, params: unknown[] = []) => {
      await assert.rejects(pool.query(sql, params), (err: { code?: string }) => err.code === '42501', sql);
    };
    // 0023 (F07): INSERT/UPDATE em `admin_users` e INSERT/DELETE em `admin_enrollment_tokens` passaram a ser
    // permitidos (a gestão de usuários do painel precisa escrever as duas) — ver a prova positiva abaixo
    // ("gestão de usuários... funciona COM o papel restrito"). DELETE em `admin_users` continua recusado: ninguém
    // é apagado, só desativado.
    await denied(`DELETE FROM admin_users`);
    await denied(`UPDATE admin_login_failures SET admin_id = NULL`);
    await denied(`DELETE FROM accounts`);
    await denied(`DELETE FROM account_credentials`);
    await denied(`DELETE FROM account_email_codes`);
    // 0059 (C1, login com Google): só UPDATE(last_used_at)/UPDATE(used_at) por coluna (ver teste dedicado);
    // apagar é só pelas funções SECURITY DEFINER, nunca DELETE/TRUNCATE direto.
    await denied(`DELETE FROM account_federated_identities`);
    await denied(`TRUNCATE account_federated_identities`);
    await denied(`UPDATE account_federated_identities SET provider_subject = 'adulterado'`);
    await denied(`DELETE FROM google_auth_challenges`);
    await denied(`TRUNCATE google_auth_challenges`);
    await denied(`UPDATE google_auth_challenges SET challenge_hash = repeat('0', 64)`);
    // 0062 (M5, C13 — push remoto): DELETE é PERMITIDO de verdade aqui (ver WRITES acima e o teste "funciona
    // COM o papel restrito" abaixo) — só TRUNCATE é recusado, como em toda tabela desta base.
    await denied(`TRUNCATE push_device_tokens`);
    await denied(`UPDATE account_consents SET version = 'adulterada'`);
    await denied(`DELETE FROM account_consents`);
    await denied(`TRUNCATE account_consents`);
    await denied(`INSERT INTO legal_document_versions (document, audience, version, text_sha256) VALUES ('terms_of_use', 'passenger', 'forjada', repeat('a', 64))`);
    await denied(`UPDATE legal_document_versions SET text_sha256 = repeat('b', 64)`);
    await denied(`DELETE FROM legal_document_versions`);
    await denied(`TRUNCATE legal_document_versions`);
    await denied(`DELETE FROM refresh_tokens`);
    await denied(`UPDATE login_attempts SET succeeded = true`);
    await denied(`DELETE FROM login_attempts`);
    await denied(`UPDATE waitlist_signups SET email = 'x@x.com'`);
    // DELETE em waitlist_signups/driver_applications passou a ser permitido (0056, L4 da fila LGPD) — ver a
    // prova positiva abaixo ("fila LGPD (fulfil/deletion)... funciona COM o papel restrito").
    await denied(`DELETE FROM email_settings`);
    await denied(`UPDATE admin_audit_log SET action = 'x'`);
    await denied(`DELETE FROM admin_audit_log`);
    await denied(`TRUNCATE admin_audit_log`);
    await denied(`INSERT INTO schema_migrations (id) VALUES ('0999_x.sql')`);
    // 0024 (D1): documento do motorista não se apaga pela API; catálogo e configuração são só leitura.
    await denied(`DELETE FROM driver_documents`);
    await denied(`TRUNCATE driver_documents`);
    await denied(`DELETE FROM drivers`);
    await denied(`DELETE FROM vehicles`);
    await denied(`INSERT INTO document_types (code, label, scope) VALUES ('forjado', 'Forjado', 'driver')`);
    await denied(`INSERT INTO document_requirement_versions (city_code, version, provisional, source) VALUES ('natal', 'forjada', false, 'forjada')`);
    await denied(`UPDATE document_requirements SET required = false`);
    await denied(`UPDATE document_rejection_reasons SET driver_text = 'adulterado pelo papel da API'`);
    await denied(`UPDATE driver_settings SET review_sla_hours = 1`);
    await denied(`DELETE FROM cities`);
    // 0025: o teto de validade por tipo é catálogo (só o operador muda).
    await denied(`UPDATE document_types SET max_validity_days = 3653`);
    // 0026 (G1): área e pontos próprios são do operador; tarifa só entra; cotação nunca muda nem se apaga pela API.
    // 0040 (decisão do dono, 03/12/2026): name/description/is_enabled/sort_order/legal_cleared_at/
    // legal_cleared_by passaram a ser coluna liberada (ver teste de coluna e o ciclo de liberação jurídica,
    // abaixo). A proteção de D-08/D-09 não é mais privilégio — é o gatilho ride_categories_guard (23514),
    // testado no bloco "0040 (D-08/D-09)" mais abaixo. slug/kind/seats/carries_passenger/
    // legal_clearance_required continuam fora da matriz (mudam o significado estrutural da categoria).
    await denied(`UPDATE ride_categories SET slug = 'forjado' WHERE slug = 'vuumbora'`);
    await denied(`UPDATE ride_categories SET kind = 'modifier' WHERE slug = 'vuumbora'`);
    await denied(`UPDATE ride_categories SET seats = 1 WHERE slug = 'vuumbora'`);
    await denied(`UPDATE ride_categories SET carries_passenger = false WHERE slug = 'vuumbora'`);
    await denied(`UPDATE ride_categories SET legal_clearance_required = false WHERE slug = 'pet'`);
    await denied(`DELETE FROM ride_categories`);
    await denied(`UPDATE service_areas SET is_active = false`);
    await denied(`INSERT INTO curated_places (code, city_code, name, address, category, lat, lng) VALUES ('forjado', 'natal', 'Forjado', 'Natal', 'landmark', -5.8, -35.2)`);
    await denied(`DELETE FROM curated_places`);
    await denied(`DELETE FROM fare_rule_versions`);
    await denied(`UPDATE fare_rule_rates SET base_cents = 0`);
    await denied(`DELETE FROM fare_rule_rates`);
    await denied(`UPDATE fare_quotes SET price_cents = 1`);
    await denied(`DELETE FROM fare_quotes`);
    await denied(`TRUNCATE fare_quotes`);
    // 0027 (C1): núcleo da corrida — grafo é do operador; eventos, PIN e exclusão nunca mudam/apagam pela API.
    await denied(`UPDATE trip_status_transitions SET to_status = 'completed'`);
    await denied(`INSERT INTO trip_status_transitions (from_status, to_status) VALUES ('completed', 'requested')`);
    // 0039 (decisão do dono, 03/12/2026): dispatch_settings ganhou UPDATE por COLUNA (ver teste de coluna,
    // abaixo); city_code (chave) e created_at continuam fora da matriz — migração de cidade, nunca UPDATE.
    await denied(`UPDATE dispatch_settings SET city_code = 'forjado' WHERE city_code = 'natal'`);
    await denied(`UPDATE dispatch_settings SET created_at = now() WHERE city_code = 'natal'`);
    await denied(`UPDATE dispatch_settings SET config_version = 999 WHERE city_code = 'natal'`);
    await denied(`DELETE FROM trips`);
    await denied(`DELETE FROM trip_offers`);
    await denied(`UPDATE trip_events SET reason = 'adulterado'`);
    await denied(`DELETE FROM trip_events`);
    await denied(`TRUNCATE trip_events`);
    await denied(`UPDATE trip_dispatch_exclusions SET reason = 'declined'`);
    await denied(`DELETE FROM trip_dispatch_exclusions`);
    await denied(`UPDATE trip_pickup_codes SET code = '0000'`);
    await denied(`DELETE FROM trip_pickup_codes`);
    await denied(`UPDATE trip_pickup_attempts SET driver_id = gen_random_uuid()`);
    await denied(`DELETE FROM trip_pickup_attempts`);
    await denied(`UPDATE idempotency_keys SET response_status = 200`);
    await denied(`DELETE FROM idempotency_keys`);
    await denied(`DELETE FROM jobs`);
    // 0028 (C2): presença/elegibilidade — quem apaga a saída do motorista é o gatilho SECURITY DEFINER, não a API.
    await denied(`DELETE FROM driver_online_state`);
    await denied(`DELETE FROM driver_presence`);
    // 0061: períodos de presença só o gatilho SECURITY DEFINER escreve — a API nem INSERT nem UPDATE nem DELETE.
    await denied(`INSERT INTO driver_presence_periods (driver_id, started_at) VALUES (gen_random_uuid(), now())`);
    await denied(`UPDATE driver_presence_periods SET ended_at = now()`);
    await denied(`DELETE FROM driver_presence_periods`);
    await denied(`UPDATE trip_location_points SET mocked = true`);
    await denied(`DELETE FROM trip_location_points`);
    await denied(`DELETE FROM driver_category_eligibility`);
    await denied(`DELETE FROM driver_preferences`);
    // 0029 (C2): favorito, avaliação, SOS e link — só TRUNCATE sai do favorito; as outras três são append-only/imutáveis.
    await denied(`TRUNCATE passenger_favorite_drivers`);
    await denied(`UPDATE trip_ratings SET stars = 1`);
    await denied(`DELETE FROM trip_ratings`);
    await denied(`TRUNCATE trip_ratings`);
    await denied(`UPDATE trip_messages SET body = 'adulterada'`);
    await denied(`DELETE FROM trip_messages`);
    await denied(`TRUNCATE trip_messages`);
    await denied(`UPDATE trip_safety_alerts SET raised_by_role = 'driver'`);
    await denied(`DELETE FROM trip_safety_alerts`);
    await denied(`TRUNCATE trip_safety_alerts`);
    await denied(`UPDATE trip_share_links SET token = 'adulterado-adulterado-adulterado'`);
    await denied(`DELETE FROM trip_share_links`);
    // 0041 (configuração editável, F3): gateway nasce por INSERT (provedor novo) e muda por UPDATE; nunca DELETE/TRUNCATE.
    await denied(`DELETE FROM payment_gateway_configs`);
    await denied(`TRUNCATE payment_gateway_configs`);
    // payment_settings é singleton semeado pela migração: nem INSERT.
    await denied(`INSERT INTO payment_settings (id) VALUES (2)`);
    await denied(`DELETE FROM payment_settings`);
    await denied(`TRUNCATE payment_settings`);
    // 0042/0043 (F2): singleton semeado VAZIO pela migração; o boot semeia por UPDATE, nunca por INSERT.
    await denied(`INSERT INTO geo_provider_settings (id) VALUES (2)`);
    await denied(`DELETE FROM geo_provider_settings`);
    await denied(`TRUNCATE geo_provider_settings`);
    await denied(`INSERT INTO document_storage_settings (id) VALUES (2)`);
    await denied(`DELETE FROM document_storage_settings`);
    await denied(`TRUNCATE document_storage_settings`);
    // 0044 (F4): comissão/cancelamento — mesma forma da tarifa; valor só entra, nunca muda nem se apaga.
    await denied(`DELETE FROM platform_fee_versions`);
    await denied(`TRUNCATE platform_fee_versions`);
    await denied(`UPDATE platform_fee_rates SET commission_bp = 0`);
    await denied(`DELETE FROM platform_fee_rates`);
    await denied(`TRUNCATE platform_fee_rates`);
    // 0050 (L0, fila LGPD): requester_email/description/protocol/received_at/due_at/
    // deadline_days_applied/created_at nunca mudam pela API (só a criação os escreve).
    await denied(`DELETE FROM privacy_requests`);
    await denied(`TRUNCATE privacy_requests`);
    await denied(`UPDATE privacy_requests SET requester_email = 'adulterado@teste.dev'`);
    await denied(`UPDATE privacy_requests SET description = 'adulterado'`);
    await denied(`UPDATE privacy_requests SET protocol = 'LGPD-2026-999999'`);
    await denied(`UPDATE privacy_requests SET received_at = now()`);
    await denied(`UPDATE privacy_requests SET due_at = now()`);
    await denied(`UPDATE privacy_requests SET deadline_days_applied = 1`);
    await denied(`UPDATE privacy_requests SET created_at = now()`);
    await denied(`UPDATE privacy_requests SET created_by = gen_random_uuid()`);
    // Trilha append-only: nem o dono conseguiria (gatilho), mas a camada 2 (papel) já recusa antes disso.
    await denied(`UPDATE privacy_request_events SET note = 'adulterado'`);
    await denied(`DELETE FROM privacy_request_events`);
    await denied(`TRUNCATE privacy_request_events`);
    await denied(`INSERT INTO privacy_request_deadlines (type, days) VALUES ('other', 1)`);
    await denied(`DELETE FROM privacy_request_deadlines`);
    await denied(`UPDATE privacy_export_tokens SET token_hash = repeat('0', 64)`);
    await denied(`DELETE FROM privacy_export_tokens`);
    await denied(`TRUNCATE privacy_export_tokens`);
    await denied(`UPDATE privacy_request_transitions SET to_status = 'fulfilled'`);
    await denied(`INSERT INTO privacy_request_transitions (from_status, to_status) VALUES ('fulfilled', 'received')`);
    // 0051 (A1, antifraude): regra nova é migração (nunca INSERT/DELETE); config_version/updated_at só o
    // gatilho muda (mesma régua de dispatch_settings/0039).
    await denied(`INSERT INTO risk_rules (code) VALUES ('VEH_PLATE_REUSED')`);
    await denied(`DELETE FROM risk_rules`);
    await denied(`TRUNCATE risk_rules`);
    await denied(`UPDATE risk_rules SET code = 'FORJADO' WHERE code = 'VEH_PLATE_REUSED'`);
    await denied(`UPDATE risk_rules SET config_version = 999 WHERE code = 'VEH_PLATE_REUSED'`);
    await denied(`UPDATE risk_rules SET updated_at = now() WHERE code = 'VEH_PLATE_REUSED'`);
    // risk_signals: nunca apaga; só case_id muda pela coluna, e o gatilho recusa o resto mesmo liberado.
    await denied(`DELETE FROM risk_signals`);
    await denied(`TRUNCATE risk_signals`);
    await denied(`UPDATE risk_signals SET observed_value = 999`);
    // risk_cases: identidade do caso é fixa; nunca apaga.
    await denied(`DELETE FROM risk_cases`);
    await denied(`TRUNCATE risk_cases`);
    await denied(`UPDATE risk_cases SET subject_account_id = gen_random_uuid()`);
    await denied(`UPDATE risk_cases SET subject_kind = 'driver'`);
    await denied(`UPDATE risk_cases SET opened_at = now()`);
    await denied(`UPDATE risk_cases SET opened_by = gen_random_uuid()`);
    // risk_holds: nunca apaga; só os três campos de liberação mudam.
    await denied(`DELETE FROM risk_holds`);
    await denied(`TRUNCATE risk_holds`);
    await denied(`UPDATE risk_holds SET expires_at = now() + interval '30 days'`);
    await denied(`UPDATE risk_holds SET case_id = gen_random_uuid()`);
    await denied(`UPDATE risk_holds SET kind = 'no_new_offers'`);
    // 0069 (backup): trocar a public_key/key_id pela credencial restrita abriria o segredo lacrado para o
    // serviço — tem de dar 42501 (§"Tabelas" do contrato: "tem de dar 42501").
    await denied(`UPDATE backup_service SET public_key = 'forjada', key_id = repeat('0', 16)`);
    await denied(`DELETE FROM backup_service`);
    // backup_requests: a API nunca tem UPDATE (quem anda o ciclo de vida é o serviço, como dono); e o
    // INSERT não alcança status/error_code/result/started_at/finished_at (ver teste de coluna acima).
    await denied(`UPDATE backup_requests SET status = 'done'`);
    await denied(`DELETE FROM backup_requests`);
    await denied(`TRUNCATE backup_requests`);
    // backup_google_connection/backup_runs/backup_files: só o serviço (conta dona) escreve.
    await denied(`UPDATE backup_google_connection SET status = 'connected'`);
    await denied(`DELETE FROM backup_runs`);
    await denied(`DELETE FROM backup_files`);
    // backup_oauth_states: só used_at muda pela coluna; o resto é fixo depois de criado, e nunca se apaga.
    await denied(`UPDATE backup_oauth_states SET nonce_hash = repeat('0', 64)`);
    await denied(`DELETE FROM backup_oauth_states`);
    // backup_alerts: append-only (dedupe por kind+reference).
    await denied(`UPDATE backup_alerts SET sent_at = now()`);
    await denied(`DELETE FROM backup_alerts`);
  });

  test('0039/0040: privilégio POR COLUNA (information_schema.column_privileges) — um GRANT na tabela inteira passaria batido se o teste olhasse só a tabela', async () => {
    const granted = await owner.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.column_privileges
        WHERE grantee = 'vuumbora_api' AND privilege_type = 'UPDATE' AND table_name IN ('dispatch_settings', 'ride_categories')
        ORDER BY table_name, column_name`,
    );
    const byTable = (table: string) => granted.rows.filter((r) => r.table_name === table).map((r) => r.column_name).sort();
    assert.deepEqual(byTable('dispatch_settings'), [
      'candidate_limit', 'favorite_max_eta_s', 'favorite_max_multiple', 'initial_radius_km', 'max_radius_km',
      'missed_offers_threshold', 'offer_ttl_seconds', 'quote_ttl_seconds', 'search_timeout_seconds',
      'supply_eta_range_width_s', 'supply_high_min_drivers', 'supply_radius_km', 'updated_by',
    ].sort(), 'city_code, created_at e config_version não entram (0039 §2.2 da arquitetura)');
    assert.deepEqual(byTable('ride_categories'), ['description', 'is_enabled', 'legal_cleared_at', 'legal_cleared_by', 'name', 'sort_order'].sort(),
      'legal_clearance_required, slug, kind, seats e carries_passenger não entram (0040) — is_enabled entra, D-08/D-09 agora é gatilho');
  });

  test('0050: privilégio POR COLUNA da fila LGPD — requester_email/description/protocol/due_at ficam de fora', async () => {
    const granted = await owner.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.column_privileges
        WHERE grantee = 'vuumbora_api' AND privilege_type = 'UPDATE'
          AND table_name IN ('privacy_requests', 'privacy_request_deadlines', 'privacy_export_tokens')
        ORDER BY table_name, column_name`,
    );
    const byTable = (table: string) => granted.rows.filter((r) => r.table_name === table).map((r) => r.column_name).sort();
    assert.deepEqual(byTable('privacy_requests'), [
      'assigned_to', 'closed_at', 'closed_by', 'identity_method', 'identity_status', 'outcome',
      'refusal_basis', 'risk_case_id', 'status', 'subject_account_id', 'subject_application_id', 'subject_kind',
      'subject_waitlist_id', 'updated_at', 'version',
    ].sort(), 'risk_case_id entra na 0057 (L7, art. 20) — a FK só existe desde essa migração');
    assert.deepEqual(byTable('privacy_request_deadlines'), ['days', 'provisional', 'updated_at', 'updated_by'].sort());
    assert.deepEqual(byTable('privacy_export_tokens'), ['used_at']);
  });

  test('0051: privilégio POR COLUNA do antifraude — risk_rules.config_version/updated_at e a identidade de risk_cases/risk_holds ficam de fora', async () => {
    const granted = await owner.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.column_privileges
        WHERE grantee = 'vuumbora_api' AND privilege_type = 'UPDATE'
          AND table_name IN ('risk_rules', 'risk_cases', 'risk_signals', 'risk_holds')
        ORDER BY table_name, column_name`,
    );
    const byTable = (table: string) => granted.rows.filter((r) => r.table_name === table).map((r) => r.column_name).sort();
    assert.deepEqual(byTable('risk_rules'), ['action', 'enabled', 'hold_hours', 'threshold', 'updated_by', 'window_hours'].sort(),
      'code, config_version e updated_at não entram (código é PK; os outros dois só o gatilho muda)');
    assert.deepEqual(byTable('risk_cases'), [
      'assigned_to', 'last_signal_at', 'priority', 'resolution', 'resolution_note', 'resolved_at',
      'resolved_by', 'signal_count', 'status', 'version',
    ].sort(), 'subject_account_id, subject_kind, opened_at e opened_by são identidade do caso — fixos depois de criado');
    assert.deepEqual(byTable('risk_signals'), ['case_id']);
    assert.deepEqual(byTable('risk_holds'), ['released_at', 'released_by', 'release_reason'].sort());
  });

  test('0059 (C1, login com Google): privilégio POR COLUNA — só last_used_at/used_at mudam pela API', async () => {
    const granted = await owner.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.column_privileges
        WHERE grantee = 'vuumbora_api' AND privilege_type = 'UPDATE'
          AND table_name IN ('account_federated_identities', 'google_auth_challenges')
        ORDER BY table_name, column_name`,
    );
    const byTable = (table: string) => granted.rows.filter((r) => r.table_name === table).map((r) => r.column_name).sort();
    assert.deepEqual(byTable('account_federated_identities'), ['last_used_at'],
      'account_id, account_type, provider, provider_subject, email_at_link e linked_at são fixos depois de criado');
    assert.deepEqual(byTable('google_auth_challenges'), ['used_at'],
      'purpose, account_type, challenge_hash, subject, account_id, email e expires_at são fixos depois de criado');
  });

  test('0069 (backup): privilégio POR COLUNA de backup_requests — o INSERT não alcança status/error_code/result/started_at/finished_at', async () => {
    const granted = await owner.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.column_privileges
        WHERE grantee = 'vuumbora_api' AND table_name = 'backup_requests' AND privilege_type = 'INSERT'
        ORDER BY column_name`,
    );
    assert.deepEqual(granted.rows.map((r) => r.column_name).sort(), ['file_id', 'id', 'kind', 'payload_sealed', 'requested_at', 'requested_by'].sort(),
      'status nasce pelo DEFAULT (queued); error_code/result/started_at/finished_at são do serviço (conta dona)');
    const updateGranted = await owner.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.column_privileges
        WHERE grantee = 'vuumbora_api' AND table_name = 'backup_requests' AND privilege_type = 'UPDATE'`,
    );
    assert.equal(updateGranted.rows.length, 0, 'a API nunca tem UPDATE em backup_requests — quem anda o ciclo de vida é o serviço, como dono');
  });
});

describe('o que a API precisa continua funcionando COM o papel restrito', () => {
  test('admin: login com 2FA, e-mail do painel (reautenticação), candidatura (aprovar) e logout', async () => {
    // Fixture com a credencial DONA: a API não cria administrador.
    const email = `dono-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const created = await owner.query<{ id: string }>(
      `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Dono', $1, $2, 'dono') RETURNING id`,
      [email, await bcrypt.hash(PASSWORD, 4)],
    );
    const adminId = created.rows[0]!.id;
    await owner.query(`INSERT INTO admin_totp (admin_id, secret_encrypted, confirmed_at) VALUES ($1, $2, now())`, [adminId, encryptSecret(base32Encode(TOTP_SECRET), KEY, adminId)]);

    const first = await send(h.t.app, 'POST', '/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.status, 'second_factor_required');
    const verified = await send(h.t.app, 'POST', '/auth/2fa/verify', { body: { challengeToken: first.body.data.challengeToken, code: hotp(TOTP_SECRET, totpStep(Date.now())) } });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    const session = { cookie: verified.sessionCookie!, csrf: verified.body.data.csrfToken as string };
    assert.equal((await send(h.t.app, 'GET', '/me', { cookie: session.cookie })).status, 200);

    // E-mail do painel: upsert em email_settings + auditoria; o código TOTP do passo seguinte (anti-replay).
    await owner.query('UPDATE admin_totp SET last_used_step = NULL WHERE admin_id = $1', [adminId]);
    const saved = await send(h.t.app, 'POST', '/settings/email', {
      ...session,
      body: { host: '8.8.8.8', port: 587, user: 'u', from: 'a@exemplo.com.br', password: 'segredo-smtp', stepUp: { password: PASSWORD, code: hotp(TOTP_SECRET, totpStep(Date.now())) } },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    await owner.query('UPDATE admin_totp SET last_used_step = NULL WHERE admin_id = $1', [adminId]);
    const removed = await send(h.t.app, 'POST', '/settings/email/password/remove', { ...session, body: { stepUp: { password: PASSWORD, code: hotp(TOTP_SECRET, totpStep(Date.now())) } } });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));

    // Formulários públicos (INSERT ... ON CONFLICT DO NOTHING) e a decisão do admin (UPDATE).
    const candidateEmail = `cand-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const application = await h.t.app.inject({
      method: 'POST',
      url: '/v1/driver-applications',
      payload: { name: 'Motorista de Teste', phone: '84988887777', email: candidateEmail, city: 'Natal', state: 'RN' },
    });
    assert.equal(application.statusCode, 200, application.body);
    const waitlist = await h.t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { email: `fila-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, profile: 'passenger' } });
    assert.equal(waitlist.statusCode, 200, waitlist.body);

    const row = await owner.query<{ id: string }>('SELECT id FROM driver_applications WHERE email = $1', [candidateEmail]);
    const approved = await send(h.t.app, 'POST', `/driver-applications/${row.rows[0]!.id}/approve`, { ...session, headers: { 'idempotency-key': randomUUID() } });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));

    // 0056 (L4 da fila LGPD): fulfil/deletion precisa de DELETE em driver_applications/waitlist_signups,
    // que a 0017 havia reservado só ao operador — prova positiva de que o papel restrito agora alcança,
    // SÓ por esta rota (dono + step-up + Idempotency-Key), sem abrir DELETE geral (ver "o que a API não
    // escreve" acima: TRUNCATE/DELETE direto por SQL continua recusado em qualquer OUTRA tabela).
    const today = new Date().toISOString().slice(0, 10);
    const otherCandidateEmail = `cand2-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const otherApplication = await h.t.app.inject({
      method: 'POST',
      url: '/v1/driver-applications',
      payload: { name: 'Candidato Dois', phone: '84988880000', email: otherCandidateEmail, city: 'Natal', state: 'RN' },
    });
    assert.equal(otherApplication.statusCode, 200, otherApplication.body);
    const otherApplicationId = (await owner.query<{ id: string }>('SELECT id FROM driver_applications WHERE email = $1', [otherCandidateEmail])).rows[0]!.id;

    const deletionRequest = await send(h.t.app, 'POST', '/privacy/requests', {
      ...session, body: { type: 'deletion', requesterEmail: otherCandidateEmail, receivedAt: today },
    });
    assert.equal(deletionRequest.status, 200, JSON.stringify(deletionRequest.body));
    const linked = await send(h.t.app, 'POST', `/privacy/requests/${deletionRequest.body.data.id}/subject`, {
      ...session, body: { subjectKind: 'driver_application', subjectId: otherApplicationId, expectedVersion: deletionRequest.body.data.version },
    });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    const verifiedIdentity = await send(h.t.app, 'POST', `/privacy/requests/${deletionRequest.body.data.id}/identity/confirm`, {
      ...session, body: { method: 'manual', note: 'Documento conferido no teste.', expectedVersion: linked.body.data.version },
    });
    assert.equal(verifiedIdentity.status, 200, JSON.stringify(verifiedIdentity.body));
    await owner.query('UPDATE admin_totp SET last_used_step = NULL WHERE admin_id = $1', [adminId]);
    const fulfilled = await send(h.t.app, 'POST', `/privacy/requests/${deletionRequest.body.data.id}/fulfil/deletion`, {
      ...session, headers: { 'idempotency-key': randomUUID() }, body: { stepUp: { password: PASSWORD, code: hotp(TOTP_SECRET, totpStep(Date.now())) } },
    });
    assert.equal(fulfilled.status, 200, JSON.stringify(fulfilled.body));
    assert.equal(fulfilled.body.data.outcome, 'application_deleted');
    assert.equal((await owner.query('SELECT 1 FROM driver_applications WHERE id = $1', [otherApplicationId])).rowCount, 0, 'a candidatura foi apagada de verdade (DELETE, não anonimização)');

    const out = await send(h.t.app, 'POST', '/auth/logout', { cookie: session.cookie, csrf: session.csrf });
    assert.equal(out.status, 200, JSON.stringify(out.body));
  });

  test('0023 (F07): gestão de usuários do painel (criar, desativar, reativar, trocar papel, ativar) funciona COM o papel restrito', async () => {
    const ownerEmail = `dono2-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const created = await owner.query<{ id: string }>(
      `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Dono Dois', $1, $2, 'dono') RETURNING id`,
      [ownerEmail, await bcrypt.hash(PASSWORD, 4)],
    );
    const ownerId = created.rows[0]!.id;
    await owner.query(`INSERT INTO admin_totp (admin_id, secret_encrypted, confirmed_at) VALUES ($1, $2, now())`, [ownerId, encryptSecret(base32Encode(TOTP_SECRET), KEY, ownerId)]);

    const login = await send(h.t.app, 'POST', '/auth/login', { body: { email: ownerEmail, password: PASSWORD } });
    const verified = await send(h.t.app, 'POST', '/auth/2fa/verify', { body: { challengeToken: login.body.data.challengeToken, code: hotp(TOTP_SECRET, totpStep(Date.now())) } });
    const session = { cookie: verified.sessionCookie!, csrf: verified.body.data.csrfToken as string };

    // INSERT em admin_users + admin_enrollment_tokens (0023): recusado antes da migração, agora precisa funcionar de verdade.
    const newEmail = `criado2-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const createdUser = await send(h.t.app, 'POST', '/users', { ...session, body: { name: 'Pessoa', email: newEmail, role: 'suporte', password: PASSWORD } });
    assert.equal(createdUser.status, 201, JSON.stringify(createdUser.body));
    const activationToken = createdUser.body.data.activationToken as string;

    // UPDATE em admin_users (desativar/reativar/trocar papel) e consumo do token (UPDATE em admin_enrollment_tokens).
    const deactivated = await send(h.t.app, 'POST', `/users/${createdUser.body.data.id}/deactivate`, { ...session, body: { password: PASSWORD } });
    assert.equal(deactivated.status, 200, JSON.stringify(deactivated.body));
    const reactivated = await send(h.t.app, 'POST', `/users/${createdUser.body.data.id}/reactivate`, { ...session, body: { password: PASSWORD } });
    assert.equal(reactivated.status, 200, JSON.stringify(reactivated.body));
    const roleChanged = await send(h.t.app, 'POST', `/users/${createdUser.body.data.id}/role`, { ...session, body: { role: 'operacao', password: PASSWORD } });
    assert.equal(roleChanged.status, 200, JSON.stringify(roleChanged.body));

    const activated = await send(h.t.app, 'POST', '/auth/activate', { body: { email: newEmail, token: activationToken, newPassword: 'Senha-Ativada-Via-Papel-Restrito-1' } });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));
  });

  test('identidade dos apps: cadastro, verificação, login, renovação, redefinição de senha e logout', async () => {
    const api = makeClient(h);
    const email = `papel-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`; // aleatório: o banco persiste entre execuções
    const created = await api.register(email);
    const verified = await api.call('POST', '/v1/auth/verify-email', { body: { accountType: 'passenger', identifier: email, code: created.code, password: PASSWORD } });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));

    const login = await api.call('POST', '/v1/auth/login', { body: { accountType: 'passenger', identifier: email, password: PASSWORD, device: DEVICE } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    const refreshed = await api.call('POST', '/v1/auth/refresh', { body: { refreshToken: login.body.data.refreshToken } });
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
    const me = await api.call('GET', '/v1/auth/me', { bearer: refreshed.body.data.accessToken });
    assert.equal(me.status, 200);

    const forgot = await api.call('POST', '/v1/auth/forgot-password', { body: { accountType: 'passenger', email } });
    assert.equal(forgot.status, 200);
    await (await import('../src/lib/background-tasks.js')).drainBackgroundTasks();
    const reset = await api.call('POST', '/v1/auth/reset-password', { body: { accountType: 'passenger', email, code: h.mailbox.lastCode(email), newPassword: 'Nova-senha-9876' } });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    const again = await api.call('POST', '/v1/auth/login', { body: { accountType: 'passenger', identifier: email, password: 'Nova-senha-9876', device: DEVICE } });
    assert.equal(again.status, 200, JSON.stringify(again.body));

    const out = await api.call('POST', '/v1/auth/logout', { body: { refreshToken: again.body.data.refreshToken } });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const outAll = await api.call('POST', '/v1/auth/logout-all', { bearer: again.body.data.accessToken });
    assert.ok([200, 401].includes(outAll.status), 'logout-all (a sessão já foi encerrada acima)');
  });

  test('exclusão de conta (delete_account, SECURITY INVOKER) funciona COM o papel restrito: a API só tem UPDATE, nunca DELETE', async () => {
    const api = makeClient(h);
    const session = await api.registerAndLogin(`exclui-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`);
    const deleted = await api.call('POST', '/v1/auth/delete-account', { bearer: session.accessToken, body: { password: PASSWORD } });
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
    assert.deepEqual(deleted.body.data, { accountDeleted: true });
    assert.equal((await api.call('GET', '/v1/auth/me', { bearer: session.accessToken })).status, 401, 'a sessão caiu junto');
    const row = await owner.query<{ status: string; email: string }>('SELECT status, email FROM accounts WHERE email = $1', [session.email]);
    assert.equal(row.rowCount, 0, 'o e-mail de verdade não mora mais em accounts (foi anonimizado)');
  });

  test('recadastro sobre conta não verificada funciona COM o papel restrito (função SECURITY DEFINER da 0020), e a função não toca conta verificada', async () => {
    const api = makeClient(h);
    const email = `substitui-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
    const first = await api.register(email, 'passenger', { password: 'Senha-do-invasor-1' });
    const second = await api.register(email, 'passenger', { password: 'Senha-da-dona-22' });
    assert.notEqual(first.account.id, second.account.id, 'a conta foi substituída (a API não tem DELETE: quem apaga é a função do dono)');
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM accounts WHERE email = $1', [email])).rows[0].n, 1);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM account_consents WHERE account_id = $1', [second.account.id])).rows[0].n, 2);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM account_consents WHERE account_id = $1', [first.account.id])).rows[0].n, 0);

    // A função, chamada pelo papel da API, recusa conta verificada e não deixa a API apagar outra coisa.
    // e-mail aleatório: o banco persiste entre execuções e o contador do kit repetiria e-mails já verificados
    const verified = await api.registerAndLogin(`verif-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`);
    const reclaim = await pool.query<{ ok: boolean }>('SELECT reclaim_unverified_account($1, $2) AS ok', ['passenger', verified.email]);
    assert.equal(reclaim.rows[0]!.ok, false);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM accounts WHERE email = $1', [verified.email])).rows[0].n, 1);
    const grants = await owner.query<{ api: boolean; pub: boolean }>(
      `SELECT has_function_privilege('vuumbora_api', 'reclaim_unverified_account(text, text)', 'EXECUTE') AS api,
              has_function_privilege('public', 'reclaim_unverified_account(text, text)', 'EXECUTE') AS pub`,
    );
    assert.deepEqual(grants.rows[0], { api: true, pub: false }, 'EXECUTE só para o papel da API');
  });

  test('banco de teste e app apontam para o mesmo banco (sanidade da fixture)', () => {
    assert.ok(env.DATABASE_URL.includes('options='), 'o app deve conectar com a opção de papel');
  });
});

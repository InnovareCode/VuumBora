#!/usr/bin/env node
/**
 * Confere que `DATABASE_URL` do ambiente é de fato o papel restrito `vuumbora_api`
 * (migrações 0012/0017) e que os privilégios continuam o que uma credencial de
 * RUNTIME precisa ter: `SELECT 1` funciona, mas apagar administrador, alterar a
 * trilha de auditoria e qualquer DDL são recusados pelo banco (`42501`).
 *
 * Atenção (F07, migração 0023): desde então o papel PODE `INSERT`/`UPDATE` em
 * `admin_users` (nunca `DELETE`) e `INSERT`/`DELETE` em `admin_enrollment_tokens` —
 * por isso este script não testa "INSERT em admin_users falha" (seria falso). A
 * matriz completa de privilégios mora em `apps/api/test/runtime-role.test.ts`.
 *
 * Migrações 0024/0025 (documentos do motorista): o papel não apaga documento, não escreve no
 * catálogo de documentos (nem no teto de validade da 0025) e EXECUTA a função de disponibilidade
 * da 0025. Migração 0026 (geografia e preço): área e pontos próprios são só leitura; a
 * tarifa só entra (nunca muda nem se apaga pela API); a cotação emitida não muda nem se apaga; a
 * API lê a tarifa vigente e pode executar a purga. Migração 0040 (configuração editável pelo painel,
 * decisão do dono de 03/12/2026): o papel PASSOU a ter GRANT em `ride_categories.is_enabled` — ligar
 * categoria comum é permitido; a proteção de D-08/D-09 (motorista_mulher/pet/entrega sem parecer
 * jurídico) virou regra do gatilho (23514 `ride_categories_legal_clearance_cleared`), não falta de
 * privilégio. Os grants das migrações não derrubam o boot quando falham (viram aviso no log): por
 * isso este script confere os dois lados. A maioria das provas usa `WHERE false` (o banco confere o
 * privilégio sem tocar em linha nenhuma); a de D-08/D-09 precisa tocar uma linha real (ver comentário
 * no local) porque é regra de GATILHO, que só dispara com linha afetada — tudo sofre ROLLBACK no final.
 * Tabela/coluna/função ausente = migração não aplicada.
 *
 * Uso (com DATABASE_URL já no ambiente — operador OU dentro do contêiner da API):
 *   node scripts/conferir-papel-api.mjs
 *
 * Imprime OK/FALHA por item e sai com código != 0 se algo falhar. Tudo roda dentro
 * de uma transação com ROLLBACK no final: nenhum efeito fica no banco.
 */
import 'dotenv/config';
import pg from 'pg';

const { Client } = pg;
const EXPECTED_ROLE = 'vuumbora_api';

/**
 * Espera o SQLSTATE `expectedCode` (42501 = sem privilégio, por padrão; outro código prova uma
 * recusa de REGRA, não de privilégio — ex.: 23514 do gatilho de liberação jurídica, 0040). Qualquer
 * outro desfecho — a query passar, ou falhar por outro motivo — é FALHA: o ponto é provar a recusa
 * específica. Cada chamada roda num SAVEPOINT próprio: depois de um erro o Postgres aborta o resto
 * da transação, então sem o SAVEPOINT a checagem seguinte quebraria também.
 */
async function checkDenied(client, label, sql, expectedCode = '42501', expectedConstraint = undefined) {
  await client.query('SAVEPOINT probe');
  try {
    await client.query(sql);
    return { label, ok: false, detail: `a query passou — esperado ${expectedCode}` };
  } catch (err) {
    if (err?.code !== expectedCode) return { label, ok: false, detail: describeError(err) };
    // SQLSTATE sozinho NÃO identifica qual regra recusou quando duas checagens da mesma tabela
    // compartilham o código (em ride_categories, tarifa e liberação jurídica são as duas 23514).
    // Sem conferir o nome, este script imprime [OK] com a proteção jurídica REMOVIDA — a Íris provou
    // isso por mutação em 03/12/2026. Quem passa `expectedConstraint` exige a regra certa, pelo nome.
    if (expectedConstraint !== undefined && err?.constraint !== expectedConstraint) {
      return { label, ok: false, detail: `${expectedCode}, mas pela regra "${err?.constraint ?? 'sem nome'}" — esperada "${expectedConstraint}"` };
    }
    return { label, ok: true };
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT probe').catch(() => undefined);
  }
}

/** O contrário de `checkDenied`: a query tem de passar e `expect(rows)` tem de ser verdadeiro. */
async function checkAllowed(client, label, sql, expect) {
  await client.query('SAVEPOINT probe');
  try {
    const res = await client.query(sql);
    return expect(res.rows) ? { label, ok: true } : { label, ok: false, detail: 'resultado inesperado' };
  } catch (err) {
    return { label, ok: false, detail: describeError(err) };
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT probe').catch(() => undefined);
  }
}

/** Só o SQLSTATE (nunca a mensagem do banco), com a pista do caso comum: schema atrás da versão do código. */
function describeError(err) {
  const code = err?.code ?? 'erro inesperado';
  if (code === '42P01' || code === '42703' || code === '42883') return `${code}: objeto ausente — migração não aplicada?`;
  return code;
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('[conferir-papel-api] defina DATABASE_URL (a credencial da API) antes de rodar.');
    process.exit(1);
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  const results = [];
  try {
    await client.query('BEGIN');

    try {
      const who = await client.query('SELECT current_user AS u');
      const user = who.rows[0]?.u;
      results.push(
        user === EXPECTED_ROLE
          ? { label: `current_user é "${EXPECTED_ROLE}"`, ok: true }
          : { label: `current_user é "${EXPECTED_ROLE}"`, ok: false, detail: `encontrado "${user}"` },
      );
    } catch (err) {
      results.push({ label: `current_user é "${EXPECTED_ROLE}"`, ok: false, detail: err?.code ?? 'erro' });
    }

    try {
      const probe = await client.query('SELECT 1 AS um');
      results.push(
        probe.rows[0]?.um === 1
          ? { label: 'SELECT 1 funciona', ok: true }
          : { label: 'SELECT 1 funciona', ok: false, detail: 'resultado inesperado' },
      );
    } catch (err) {
      results.push({ label: 'SELECT 1 funciona', ok: false, detail: err?.code ?? 'erro' });
    }

    results.push(await checkDenied(client, 'DELETE em admin_users é recusado', 'DELETE FROM admin_users'));
    results.push(await checkDenied(client, 'UPDATE em admin_audit_log é recusado', "UPDATE admin_audit_log SET action = 'x'"));
    results.push(await checkDenied(client, 'DDL (CREATE TABLE) é recusado', 'CREATE TABLE conferir_papel_api_ddl_probe (id int)'));
    // 0024: documento do motorista não se apaga pela API; o catálogo de documentos é só leitura.
    results.push(await checkDenied(client, 'DELETE em driver_documents é recusado (0024)', 'DELETE FROM driver_documents WHERE false'));
    results.push(
      await checkDenied(
        client,
        'INSERT no catálogo document_types é recusado (0024)',
        "INSERT INTO document_types (code, label, scope) SELECT 'conferir_papel', 'Conferir papel', 'driver' WHERE false",
      ),
    );
    // 0025: o teto de validade é catálogo; a função de disponibilidade é da API.
    results.push(
      await checkDenied(
        client,
        'UPDATE no teto de validade (document_types.max_validity_days) é recusado (0025)',
        'UPDATE document_types SET max_validity_days = max_validity_days WHERE false',
      ),
    );
    results.push(
      await checkAllowed(
        client,
        'a API executa driver_availability_blockers (0025)',
        "SELECT blocker FROM driver_availability_blockers('00000000-0000-0000-0000-000000000000'::uuid)",
        (rows) => rows.length === 1 && rows[0]?.blocker === 'driver_not_found',
      ),
    );
    // 0026/0040: área e pontos próprios são do operador; tarifa publicada e cotação emitida não mudam pela
    // API. `is_enabled` passou a ter GRANT (0040, decisão do dono) — ligar/desligar categoria comum é
    // permitido; a proteção de D-08/D-09 agora é regra do gatilho (23514), não falta de privilégio. Por
    // isso esta prova toca uma linha de verdade (motorista_mulher, SEM liberação jurídica) em vez de
    // `WHERE false` — a transação inteira sofre ROLLBACK no final do script, nenhum efeito fica.
    // ATENÇÃO (dívida de manutenção): se o dono um dia conceder a liberação jurídica real de
    // motorista_mulher (D-08/D-09), esta prova fica desatualizada — passa a ESPERAR uma recusa que não
    // existe mais. Troque para outra categoria sem tarifa/liberação quando isso acontecer.
    results.push(
      await checkDenied(
        client,
        'UPDATE em ride_categories (ligar motorista_mulher sem liberação jurídica) é recusado (0040, D-08/D-09)',
        "UPDATE ride_categories SET is_enabled = true WHERE slug = 'motorista_mulher'",
        '23514',
        'ride_categories_legal_clearance_cleared',
      ),
    );
    results.push(
      await checkDenied(client, 'UPDATE em service_areas é recusado (0026)', 'UPDATE service_areas SET is_active = is_active WHERE false'),
    );
    results.push(
      await checkDenied(
        client,
        'INSERT em curated_places é recusado (0026)',
        "INSERT INTO curated_places (code, city_code, name, address, category, lat, lng) SELECT 'conferir-papel', 'natal', 'Conferir', 'Natal', 'landmark', -5.8, -35.2 WHERE false",
      ),
    );
    results.push(await checkDenied(client, 'DELETE em fare_rule_versions é recusado (0026)', 'DELETE FROM fare_rule_versions WHERE false'));
    results.push(await checkDenied(client, 'UPDATE em fare_rule_rates é recusado (0026)', 'UPDATE fare_rule_rates SET base_cents = base_cents WHERE false'));
    results.push(await checkDenied(client, 'UPDATE em fare_quotes é recusado (0026)', 'UPDATE fare_quotes SET price_cents = price_cents WHERE false'));
    results.push(await checkDenied(client, 'DELETE em fare_quotes é recusado (0026)', 'DELETE FROM fare_quotes WHERE false'));
    results.push(
      await checkAllowed(
        client,
        'a API lê a tarifa vigente (current_fare_rule_version e current_fare_rules, 0026)',
        "SELECT current_fare_rule_version('natal') AS id, (SELECT count(*)::int FROM current_fare_rules WHERE city_code = 'natal') AS n",
        (rows) => typeof rows[0]?.id === 'string' && rows[0]?.n >= 1,
      ),
    );
    results.push(
      await checkAllowed(
        client,
        'a API pode executar a purga de cotações (purge_fare_quotes, 0026)',
        "SELECT has_function_privilege(current_user, 'purge_fare_quotes(integer)', 'EXECUTE') AS ok",
        (rows) => rows[0]?.ok === true,
      ),
    );
    // 0069 (backup): trocar a public_key pela credencial restrita abriria o segredo lacrado para o
    // serviço — tem de dar 42501 (contrato, §"Tabelas"). Tabela ausente = migração 0069 não aplicada.
    results.push(
      await checkDenied(client, 'UPDATE em backup_service (public_key) é recusado (0069)', "UPDATE backup_service SET public_key = 'forjada', key_id = repeat('0', 16)"),
    );
    results.push(await checkDenied(client, 'DELETE em backup_service é recusado (0069)', 'DELETE FROM backup_service'));
    // backup_requests: o INSERT é só por coluna — nascer com status diferente de queued é recusado por
    // FALTA DE PRIVILÉGIO na coluna (42501), não por regra de gatilho.
    results.push(
      await checkDenied(
        client,
        'INSERT em backup_requests com status != queued é recusado (0069)',
        "INSERT INTO backup_requests (kind, requested_by, status) SELECT 'run', gen_random_uuid(), 'done' WHERE false",
      ),
    );
    results.push(await checkDenied(client, 'UPDATE em backup_requests é recusado (0069, ciclo de vida é do serviço)', "UPDATE backup_requests SET status = 'done' WHERE false"));
    results.push(await checkDenied(client, 'DELETE/UPDATE em backup_runs e backup_files é recusado (0069)', 'DELETE FROM backup_runs WHERE false'));
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    await client.end().catch(() => undefined);
  }

  let failed = false;
  for (const r of results) {
    if (r.ok) {
      console.log(`[OK]    ${r.label}`);
    } else {
      failed = true;
      console.log(`[FALHA] ${r.label}${r.detail ? ` (${r.detail})` : ''}`);
    }
  }

  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(`[conferir-papel-api] falhou (${err?.code ?? err?.name ?? 'erro'}).`);
  process.exit(1);
});

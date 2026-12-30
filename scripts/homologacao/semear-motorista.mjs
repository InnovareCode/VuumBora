/**
 * Cria (ou reaproveita) UM motorista aprovado no servidor de HOMOLOGAÇÃO, para o motorista simulado.
 * Precisa de DATABASE_URL (credencial dona), MOTORISTA_EMAIL e MOTORISTA_HASH (bcrypt) no ambiente.
 * Recusa produção: exige NODE_ENV=test e ALLOW_UNBILLED_TRIPS=true, que a produção força a falso.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import pg from 'pg';

const { NODE_ENV, ALLOW_UNBILLED_TRIPS, MOTORISTA_EMAIL: email, MOTORISTA_HASH: hash, DATABASE_URL } = process.env;
if (NODE_ENV !== 'test' || ALLOW_UNBILLED_TRIPS !== 'true') throw new Error('só roda em homologação');
if (!email?.endsWith('@hml.vuumbora.com.br') || !hash?.startsWith('$2')) {
  throw new Error('MOTORISTA_EMAIL (@hml.vuumbora.com.br) e MOTORISTA_HASH são obrigatórios');
}

const digits = (n) => Array.from({ length: n }, () => randomInt(10)).join('');
function cpf() {
  const d = Array.from({ length: 9 }, () => randomInt(10));
  if (d.every((x) => x === d[0])) d[0] = (d[0] + 1) % 10;
  for (const len of [9, 10]) d.push(((d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0) * 10) % 11) % 10);
  return d.join('');
}
const validUntil = new Date(Date.now() + 300 * 86_400_000).toISOString().slice(0, 10);

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
try {
  await db.query('BEGIN');
  const found = await one(`SELECT id FROM accounts WHERE account_type = 'driver' AND email = $1`, [email]);
  if (found) {
    await db.query(`UPDATE account_credentials SET password_hash = $2 WHERE account_id = $1`, [found.id, hash]);
  } else {
    const { id } = await one(
      `INSERT INTO accounts (account_type, email, full_name, birth_date, email_verified_at)
       VALUES ('driver', $1, 'Motorista Simulado', '1990-05-15', now()) RETURNING id`, [email]);
    await db.query(`INSERT INTO account_credentials (account_id, password_hash) VALUES ($1, $2)`, [id, hash]);
    const reviewer = await one(
      `INSERT INTO admin_users (name, email, password_hash, role) VALUES ('Revisor de teste', $1, $2, 'revisor_documentos') RETURNING id`,
      [`revisor-${randomUUID().slice(0, 8)}@hml.vuumbora.com.br`, `$2b$04$${randomBytes(40).toString('hex').slice(0, 53)}`]);
    await db.query(
      `INSERT INTO driver_applications (name, email, phone, city, state, status)
       VALUES ('Motorista Simulado', $1, '84999990000', 'Natal', 'RN', 'approved')`, [email]);
    await db.query(`SELECT * FROM link_driver_application($1, 'natal')`, [id]);
    await db.query(
      `UPDATE drivers SET cpf = $2, cnh_number = $3, cnh_category = 'B', cnh_expires_on = current_date + 365,
              address_postal_code = '59020000', address_street = 'Rua de Teste', address_number = '10',
              address_neighborhood = 'Tirol', address_city = 'Natal', address_state = 'RN'
        WHERE account_id = $1`, [id, cpf(), digits(11)]);
    const vehicle = await one(
      `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color)
       VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`, [id, `TST${digits(1)}A${digits(2)}`]);
    for (const type of ['cnh', 'crlv', 'criminal_record', 'inss', 'profile_photo']) {
      const doc = await one(
        `INSERT INTO driver_documents (driver_id, type_code, vehicle_id, storage_key, content_type, size_bytes, sha256)
         VALUES ($1, $2, $3, $4, 'image/jpeg', 204800, $5) RETURNING id`,
        [id, type, type === 'crlv' ? vehicle.id : null, `driver-docs/${id}/${randomUUID()}.jpg`, 'a'.repeat(64)]);
      await db.query(`UPDATE driver_documents SET status = 'submitted' WHERE id = $1`, [doc.id]);
      await db.query(`UPDATE driver_documents SET status = 'approved', reviewed_by = $2, expires_on = $3::date WHERE id = $1`,
        [doc.id, reviewer.id, ['cnh', 'crlv', 'criminal_record'].includes(type) ? validUntil : null]);
    }
    await db.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [id]);
  }
  await db.query('COMMIT');
  console.log(found ? 'MOTORISTA_JA_EXISTIA_SENHA_ATUALIZADA' : 'MOTORISTA_CRIADO');
} catch (err) {
  await db.query('ROLLBACK');
  console.error('FALHOU', err.code ?? '', err.constraint ?? '', err.message);
  process.exitCode = 1;
} finally {
  await db.end();
}

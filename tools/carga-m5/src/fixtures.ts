/**
 * Fixtures do arnês C8 — a mesma receita de `apps/api/test/dispatch-flow.test.ts` (motorista aprovado com
 * veículo ativo, cotação válida), reescrita aqui para não importar arquivo de TESTE de dentro de uma
 * ferramenta (`tools/**`). Toda escrita é pela credencial DONA (`db.owner`) — exatamente o que a API real
 * não tem permissão de fazer (candidatura, documentos, aprovação).
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const randomPlate = () => `${letters(3)}${digits(1)}${letters(1)}${digits(2)}`;

function randomCpf(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (d.every((x) => x === d[0])) d[0] = (d[0]! + 1) % 10;
  for (const len of [9, 10]) d.push((((d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0)) * 10) % 11) % 10);
  return d.join('');
}

const isoDaysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const VALID_UNTIL = isoDaysFromNow(300);

export type Audience = 'passenger' | 'driver';

/** Cria uma conta ativa (credencial DONA; a API cria conta pelo cadastro). */
export async function insertAccount(owner: Pool, accountType: Audience, label = 'carga'): Promise<string> {
  const email = `${label}-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`;
  const result = await owner.query<{ id: string }>(
    `INSERT INTO accounts (account_type, email, full_name, birth_date) VALUES ($1, $2, 'Robô de Carga M5', '1990-05-15') RETURNING id`,
    [accountType, email],
  );
  return result.rows[0]!.id;
}

export async function createReviewer(owner: Pool): Promise<string> {
  const res = await owner.query<{ id: string }>(
    `INSERT INTO admin_users (name, email, password_hash, role) VALUES ($1, $2, $3, 'revisor_documentos') RETURNING id`,
    [`Revisor Carga M5`, `revisor-${randomUUID().slice(0, 8)}@teste.vuumbora.dev`, `$2b$04$${'x'.repeat(53)}`],
  );
  return res.rows[0]!.id;
}

export interface DriverFixture {
  readonly driverId: string;
  readonly vehicleId: string;
}

/** Motorista APROVADO com veículo ATIVO — igual à receita de `trip-core-db.test.ts`/`dispatch-flow.test.ts`. */
export async function driverWithVehicle(owner: Pool, reviewerId: string, label: string): Promise<DriverFixture> {
  const driverId = await insertAccount(owner, 'driver', label);
  const email = (await owner.query<{ email: string }>(`UPDATE accounts SET email_verified_at = now() WHERE id = $1 RETURNING email`, [driverId])).rows[0]!.email;
  await owner.query(`INSERT INTO driver_applications (name, email, phone, city, state, status) VALUES ('Motorista de Carga M5', $1, '84999990000', 'Natal', 'RN', 'approved')`, [email]);
  await owner.query(`SELECT * FROM link_driver_application($1, $2)`, [driverId, 'natal']);
  await owner.query(
    `UPDATE drivers SET cpf = $2, cnh_number = $3, cnh_category = 'B', cnh_expires_on = current_date + 365,
            address_postal_code = '59020000', address_street = 'Rua de Teste', address_number = '10',
            address_neighborhood = 'Tirol', address_city = 'Natal', address_state = 'RN'
      WHERE account_id = $1`,
    [driverId, randomCpf(), digits(11)],
  );
  const vehicle = await owner.query<{ id: string }>(
    `INSERT INTO vehicles (driver_id, plate, brand, model, manufacture_year, color) VALUES ($1, $2, 'Fiat', 'Argo', 2022, 'Prata') RETURNING id`,
    [driverId, randomPlate()],
  );
  const vehicleId = vehicle.rows[0]!.id;
  for (const type of ['cnh', 'crlv', 'criminal_record', 'inss', 'profile_photo']) {
    const doc = await owner.query<{ id: string }>(
      `INSERT INTO driver_documents (driver_id, type_code, vehicle_id, storage_key, content_type, size_bytes, sha256)
       VALUES ($1, $2, $3, $4, 'image/jpeg', 204800, $5) RETURNING id`,
      [driverId, type, type === 'crlv' ? vehicleId : null, `driver-docs/${driverId}/${randomUUID()}.jpg`, 'a'.repeat(64)],
    );
    await owner.query(`UPDATE driver_documents SET status = 'submitted' WHERE id = $1`, [doc.rows[0]!.id]);
    await owner.query(`UPDATE driver_documents SET status = 'approved', reviewed_by = $2, expires_on = $3::date WHERE id = $1`, [
      doc.rows[0]!.id,
      reviewerId,
      ['cnh', 'crlv', 'criminal_record'].includes(type) ? VALID_UNTIL : null,
    ]);
  }
  await owner.query(`UPDATE drivers SET status = 'approved', approved_at = now() WHERE account_id = $1`, [driverId]);
  return { driverId, vehicleId };
}

/** Origem/destino SEMPRE dentro da área de serviço real de Natal (`fare_quotes_inside_service_area`). */
export const ORIGIN = { lat: -5.811, lng: -35.2065 };
export const DESTINATION = { lat: -5.8429, lng: -35.2113 };

export const currentFareVersion = async (owner: Pool): Promise<string> =>
  (await owner.query<{ id: string }>(`SELECT current_fare_rule_version('natal') AS id`)).rows[0]!.id;

/** Cotação válida por 5 min, exatamente como o `fare_quotes` real emitiria (versão de TESTE semeada, N8). */
export async function insertFareQuote(owner: Pool, accountId: string, category = 'vuumbora'): Promise<string> {
  const version = await currentFareVersion(owner);
  const res = await owner.query<{ id: string }>(
    `INSERT INTO fare_quotes (account_id, fare_version_id, category_slug, origin_lat, origin_lng, origin_label,
                               destination_lat, destination_lng, destination_label, distance_m, duration_s,
                               price_cents, signature, expires_at)
     VALUES ($1, $2, $3, $4, $5, 'Midway Mall', $6, $7, 'Natal Shopping', 4200, 600, 1500, $8, clock_timestamp() + interval '300 seconds')
     RETURNING id`,
    [accountId, version, category, ORIGIN.lat, ORIGIN.lng, DESTINATION.lat, DESTINATION.lng, 'a'.repeat(64)],
  );
  return res.rows[0]!.id;
}

/** Posição de um motorista espalhada dentro do raio inicial de busca (3 km, §3.2 passo 1) — contenção real entre eles. */
export function scatteredPosition(index: number): { readonly lat: number; readonly lng: number } {
  const angle = (index * 47) % 360; // espalha sem agrupar motoristas vizinhos na mesma direção
  const radiusKm = 0.3 + (index % 11) * 0.22; // 0.3..2.5 km, dentro do raio inicial de 3 km
  const rad = (angle * Math.PI) / 180;
  const dLat = (radiusKm / 111) * Math.cos(rad);
  const dLng = (radiusKm / (111 * Math.cos((ORIGIN.lat * Math.PI) / 180))) * Math.sin(rad);
  return { lat: ORIGIN.lat + dLat, lng: ORIGIN.lng + dLng };
}

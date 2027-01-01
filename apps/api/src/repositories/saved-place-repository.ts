/** `passenger_saved_places` (migração 0068): casa, trabalho e favoritos do passageiro. */
import type { Pool } from 'pg';

/** Teto por pessoa: lista de atalhos, não agenda de endereços. */
export const MAX_SAVED_PLACES = 20;

export type SavedPlaceKind = 'home' | 'work' | 'favorite';

export interface SavedPlaceDto {
  readonly id: string;
  readonly kind: SavedPlaceKind;
  readonly name: string;
  readonly address: string;
  readonly neighborhood?: string;
  readonly lat: number;
  readonly lng: number;
}

/** Casa, trabalho e depois os favoritos, do mais antigo ao mais novo (a ordem não muda sozinha). */
export async function listSavedPlaces(pool: Pool, passengerId: string): Promise<readonly SavedPlaceDto[]> {
  const result = await pool.query<Omit<SavedPlaceDto, 'neighborhood'> & { readonly neighborhood: string | null }>(
    `SELECT id, kind, name, address, neighborhood, lat, lng FROM passenger_saved_places WHERE passenger_id = $1
      ORDER BY CASE kind WHEN 'home' THEN 0 WHEN 'work' THEN 1 ELSE 2 END, created_at, id`,
    [passengerId],
  );
  return result.rows.map(({ neighborhood, ...row }) => ({ ...row, ...(neighborhood ? { neighborhood } : {}) }));
}

/** Cria ou altera. Casa e trabalho são únicos: salvar outro substitui o anterior. */
export async function saveSavedPlace(pool: Pool, passengerId: string, place: SavedPlaceDto): Promise<'ok' | 'limit_reached'> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Dois envios ao mesmo tempo da mesma pessoa entram um de cada vez: sem isto passariam do teto ou colidiriam na casa.
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('saved_places:' || $1, 0))`, [passengerId]);
    if (place.kind !== 'favorite') {
      await client.query(`DELETE FROM passenger_saved_places WHERE passenger_id = $1 AND kind = $2 AND id <> $3`, [passengerId, place.kind, place.id]);
    }
    const others = await client.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM passenger_saved_places WHERE passenger_id = $1 AND id <> $2`,
      [passengerId, place.id],
    );
    if (others.rows[0]!.total >= MAX_SAVED_PLACES) {
      await client.query('ROLLBACK');
      return 'limit_reached';
    }
    await client.query(
      `INSERT INTO passenger_saved_places (passenger_id, id, kind, name, address, neighborhood, lat, lng)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (passenger_id, id) DO UPDATE
         SET kind = EXCLUDED.kind, name = EXCLUDED.name, address = EXCLUDED.address,
             neighborhood = EXCLUDED.neighborhood, lat = EXCLUDED.lat, lng = EXCLUDED.lng`,
      [passengerId, place.id, place.kind, place.name, place.address, place.neighborhood ?? null, place.lat, place.lng],
    );
    await client.query('COMMIT');
    return 'ok';
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteSavedPlace(pool: Pool, passengerId: string, id: string): Promise<void> {
  await pool.query(`DELETE FROM passenger_saved_places WHERE passenger_id = $1 AND id = $2`, [passengerId, id]);
}

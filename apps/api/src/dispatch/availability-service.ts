/**
 * Disponibilidade PERSISTIDA do motorista (M5, fatia C5 — `docs/plano-m5.md` N12, §9). Antes desta fatia,
 * `services/driver-onboarding-service.ts#setAvailability` só aplicava a REGRA (M3); esta função é o que
 * agora GRAVA o estado (`driver_online_state`/`driver_presence`, migração 0028) e some chamada por
 * `routes/driver-route.ts` no lugar da antiga.
 *
 * Reusa (importa, nunca edita) a regra de bloqueio do M3 — `availabilityConflict`/`availabilityBlockers` —
 * para não duplicar "o que impede ficar online" em dois lugares.
 */
import type { Pool } from 'pg';
import { availabilityConflict } from '../domain/driver-onboarding.js';
import { availabilityBlockers } from '../repositories/driver-repository.js';
import { findOpenCheck, isPeriodicCheckDue, openCheck, profilePhotoState } from '../repositories/identity-check-repository.js';
import { findDriverOnlineState, hasPendingOfferForDriver, upsertDriverOnlineState, upsertDriverPresence, type OfflineReason } from './repository.js';

export type AvailabilityOutcome =
  | { readonly kind: 'ok'; readonly phase: 'online' | 'offline' }
  /** `under_review` (A3): contenção `no_new_offers` vigente (`risk_holds`) — a varredura abre o caso, o dono decide. */
  | { readonly kind: 'driver_not_approved' | 'document_expired' | 'under_review' }
  /** 0065: a foto é o que falta no cadastro, ou é hora da selfie (docs/contrato-foto-motorista.md). */
  | { readonly kind: 'photo_required' | 'photo_under_review' | 'selfie_required' }
  /** §9 (acréscimo C5): desligar com uma oferta de corrida pendente é recusado — responda a oferta primeiro. */
  | { readonly kind: 'offer_pending' }
  /** 0064: cancelou demais hoje; `GET` da disponibilidade diz até quando. */
  | { readonly kind: 'cancel_pause' };

export interface AvailabilitySnapshot {
  readonly phase: 'online' | 'offline';
  /** Por que o SERVIDOR o tirou do ar; `null` quando está online ou nunca ligou. */
  readonly reason: OfflineReason | null;
  /** ISO 8601: pausa por cancelamentos ainda valendo. */
  readonly pausedUntil?: string;
}

/** Leitura para o app descobrir que foi desligado sem ter pedido (ofertas perdidas, documento vencido, suspensão). */
export async function readAvailability(pool: Pool, driverId: string): Promise<AvailabilitySnapshot> {
  const state = await findDriverOnlineState(pool, driverId);
  return state?.online
    ? { phase: 'online', reason: null }
    : { phase: 'offline', reason: state?.offlineReason ?? null, ...(state?.pausedUntil ? { pausedUntil: state.pausedUntil.toISOString() } : {}) };
}

export interface AvailabilityPoint {
  readonly latitude: number;
  readonly longitude: number;
}

/**
 * `point` é obrigatório (e já validado) quando `online: true` — `routes/driver-route.ts#parseAvailabilityBody`
 * garante isso ANTES de chamar esta função (400 `invalid_body` sem ele, nem chega aqui).
 * `selfieAvailable: false` (sem armazenamento de arquivos) não abre a selfie de rotina, que ninguém conseguiria enviar.
 */
export async function setAvailabilityPersisted(pool: Pool, driverId: string, online: boolean, point: AvailabilityPoint | null, selfieAvailable = true): Promise<AvailabilityOutcome> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (!online) {
      // §9: "desligar com oferta pendente a recusa" — a única exceção ao R7 (ficar offline sempre funciona):
      // a oferta precisa de uma resposta antes do motorista desaparecer do ar.
      if (await hasPendingOfferForDriver(client, driverId)) {
        await client.query('ROLLBACK');
        return { kind: 'offer_pending' };
      }
      // SAVEPOINT (mesma lição da C4, bug 1): sem ele, o 23503 esperado deixaria a transação ABORTADA para
      // o `COMMIT` seguinte. Conta de motorista nunca LIGADA a uma candidatura (sem linha em `drivers`):
      // nada a persistir — "desligar sempre funciona" (R7) continua valendo, só não há estado de despacho
      // ainda para uma conta que nunca chegou a ser um motorista de verdade.
      await client.query('SAVEPOINT offline_upsert');
      try {
        await upsertDriverOnlineState(client, driverId, false);
        await client.query('RELEASE SAVEPOINT offline_upsert');
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT offline_upsert');
        const pg = err as { readonly code?: string };
        if (pg.code !== '23503') throw err;
      }
      await client.query('COMMIT');
      return { kind: 'ok', phase: 'offline' };
    }

    const blockers = await availabilityBlockers(client, driverId);
    const conflict = availabilityConflict(blockers.map((row) => row.blocker));
    if (conflict) {
      // Motorista aprovado a quem só falta a foto: o app leva à câmera em vez de mandar esperar.
      const onlyPhoto = blockers.every((row) => row.blocker === 'document_missing' && row.typeCode === 'profile_photo');
      const photo = onlyPhoto ? await profilePhotoState(client, driverId) : null;
      await client.query('ROLLBACK');
      return { kind: photo === null ? conflict : photo === 'submitted' ? 'photo_under_review' : 'photo_required' };
    }

    if ((await findDriverOnlineState(client, driverId))?.pausedUntil) {
      await client.query('ROLLBACK');
      return { kind: 'cancel_pause' };
    }

    const pending = await findOpenCheck(client, driverId);
    if (pending || (selfieAvailable && (await isPeriodicCheckDue(client, driverId)))) {
      if (!pending) await openCheck(client, driverId, 'periodic');
      await client.query('COMMIT');
      return { kind: 'selfie_required' };
    }

    await upsertDriverOnlineState(client, driverId, true);
    await upsertDriverPresence(client, driverId, { lat: point!.latitude, lng: point!.longitude, heading: null, accuracyM: null, mocked: false, at: new Date() });
    await client.query('COMMIT');
    return { kind: 'ok', phase: 'online' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

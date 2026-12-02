/**
 * Robô MOTORISTA do arnês C8 (`docs/plano-m5.md` §11). Cada robô liga uma vez e fica num laço: espera
 * oferta, decide uma ação (normal ou ADVERSÁRIA) e, se aceitar de verdade, avança a corrida até `completed`
 * para voltar a ser candidato. Chama as MESMAS funções de serviço da API real (`offer-service.ts`,
 * `availability-service.ts`) com o pool do papel `vuumbora_api` — nunca a rota HTTP (não há servidor de pé),
 * mas é a MESMA camada de regra+transação que a rota chama.
 */
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { FastifyBaseLogger } from 'fastify';
import { acceptOffer, declineOffer, getCurrentOffer } from '../../../apps/api/src/dispatch/offer-service.js';
import { setAvailabilityPersisted } from '../../../apps/api/src/dispatch/availability-service.js';
import { advanceAssignedTripToCompleted } from './advance-trip.js';
import { sleep, type Stats } from './stats.js';

export interface DriverBotConfig {
  readonly driverId: string;
  readonly position: { readonly lat: number; readonly lng: number };
  readonly pollMs: number;
  readonly offerTtlMs: number;
  /** Chance INDEPENDENTE (não concorre com as de baixo): tenta aceitar a oferta de OUTRO motorista antes de tratar a própria. */
  readonly pForeignAccept: number;
  /** As três de baixo são bandas CUMULATIVAS de uma mesma rolagem — mutuamente exclusivas entre si e com o aceite normal (o resto). */
  readonly pDoubleAccept: number;
  readonly pLateAccept: number;
  readonly pDecline: number;
}

export interface DriverBotHandle {
  stop(): void;
  done: Promise<void>;
}

async function pickForeignPendingOfferId(owner: Pool, selfDriverId: string): Promise<string | null> {
  const row = (
    await owner.query<{ id: string }>(`SELECT id FROM trip_offers WHERE status = 'pending' AND driver_id <> $1 ORDER BY created_at DESC LIMIT 1`, [selfDriverId])
  ).rows[0];
  return row?.id ?? null;
}

/** `findCandidates` só aceita `driver_presence.fix_at` com menos de 30s (`dispatch/repository.ts`) — sem
 * refrescar, o robô para de ser candidato depois de 30s e toda corrida seguinte fica presa em
 * `searching_driver` sem NENHUM candidato (medido: 20/105 corridas presas no primeiro ensaio desta mesma
 * ferramenta, até este refresco existir). Metade da janela, com folga de verdade. */
const PRESENCE_REFRESH_MS = 12_000;

export function startDriverBot(apiPool: Pool, ownerPool: Pool, log: FastifyBaseLogger, stats: Stats, config: DriverBotConfig): DriverBotHandle {
  const deps = { pool: apiPool, log };
  const point = { latitude: config.position.lat, longitude: config.position.lng };
  let stopped = false;

  const done = (async () => {
    const online = await setAvailabilityPersisted(apiPool, config.driverId, true, point);
    if (online.kind !== 'ok') {
      log.error({ event: 'carga_m5_driver_bot_offline_failed', driverId: config.driverId, outcome: online });
      return;
    }

    const presenceLoop = (async () => {
      while (!stopped) {
        await sleep(PRESENCE_REFRESH_MS);
        if (stopped) break;
        await setAvailabilityPersisted(apiPool, config.driverId, true, point).catch(() => undefined);
      }
    })();

    while (!stopped) {
      const offer = await getCurrentOffer(apiPool, config.driverId);
      if (!offer) {
        await sleep(config.pollMs);
        continue;
      }

      if (Math.random() < config.pForeignAccept) {
        const foreignId = await pickForeignPendingOfferId(ownerPool, config.driverId);
        if (foreignId) {
          stats.foreignOfferAttempts++;
          const res = await acceptOffer(deps, config.driverId, foreignId, randomUUID());
          if (res.kind === 'ok') stats.foreignOfferWronglyOk++; // NUNCA deveria acontecer: a oferta é de outro motorista.
        }
        // segue para tratar a oferta PRÓPRIA normalmente, abaixo — o ataque não consome o turno.
      }

      // Bandas cumulativas, mutuamente exclusivas, de UMA ÚNICA rolagem: [0,pDoubleAccept) duplo aceite,
      // [pDoubleAccept,pLateAccept) aceite tardio, [pLateAccept,pDecline) recusa, o resto aceite normal.
      const roll = Math.random();

      if (roll < config.pDoubleAccept) {
        stats.doubleAcceptRaces++;
        const [r1, r2] = await Promise.all([
          acceptOffer(deps, config.driverId, offer.offerId, randomUUID()),
          acceptOffer(deps, config.driverId, offer.offerId, randomUUID()),
        ]);
        const oks = [r1, r2].filter((r) => r.kind === 'ok');
        // Violação de verdade é SÓ "os dois venceram" (dupla atribuição). "Nenhum venceu" é legítimo: um
        // TERCEIRO (cancelamento do passageiro, expire_offer) pode ter resolvido a oferta entre o momento
        // em que o robô a leu e os dois `acceptOffer` concorrentes rodarem — não é bug, é o jogo.
        if (oks.length > 1) stats.doubleAcceptViolations++;
        else if (oks.length === 0) stats.doubleAcceptBothLost++;
        const winner = oks[0];
        if (winner && winner.kind === 'ok') {
          stats.accepted++;
          if (await advanceAssignedTripToCompleted(ownerPool, winner.tripId, config.driverId)) stats.completed++;
        }
        continue;
      }

      if (roll < config.pLateAccept) {
        stats.lateAcceptAttempts++;
        await sleep(config.offerTtlMs + 400); // espera vencer de verdade (o worker roda expire_offer nesse meio).
        const res = await acceptOffer(deps, config.driverId, offer.offerId, randomUUID());
        if (res.kind === 'ok') stats.lateAcceptWronglyOk++; // NUNCA deveria aceitar depois do prazo.
        continue;
      }

      if (roll < config.pDecline) {
        await declineOffer(deps, config.driverId, offer.offerId, 'too_far');
        stats.declined++;
        continue;
      }

      const res = await acceptOffer(deps, config.driverId, offer.offerId, randomUUID());
      if (res.kind === 'ok') {
        stats.accepted++;
        if (await advanceAssignedTripToCompleted(ownerPool, res.tripId, config.driverId)) stats.completed++;
      }
      // 'offer_taken'/'offer_expired' aqui = outro ataque (ou o passageiro cancelando) venceu primeiro — não é bug, é o jogo.
    }
    await presenceLoop;
  })();

  return {
    stop() {
      stopped = true;
    },
    done,
  };
}

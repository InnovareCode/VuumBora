/**
 * Configuração de geografia/Mapbox VIVA (F3, 03/12/2026 — pendência declarada em
 * `docs/arquitetura-configuracao-painel.md` §4.1 e na rodada anterior): hoje `app.ts#geoSetupFromEnv` lê o
 * ambiente só no BOOT, então salvar um token novo pelo painel (`geo_provider_settings`, migração 0042) só
 * valia depois de reiniciar o processo. Este módulo relê o banco periodicamente (cache-aside com TTL — a
 * "rede de segurança" do §4.1) e reconstrói o provedor do Mapbox quando o `config_version` muda.
 *
 * Replica-safe de propósito: cada processo (API ou trabalhador) consulta o PRÓPRIO cache, sem estado
 * compartilhado entre réplicas — é exatamente o "funciona com várias réplicas" pedido, sem exigir nenhuma
 * peça nova de infraestrutura (nenhum LISTEN/NOTIFY aqui: ver a limitação declarada abaixo).
 *
 * Limitação DECLARADA, não escondida: sem LISTEN/NOTIFY, a defasagem entre o painel salvar e esta função
 * perceber é de até `pollMs` (padrão 15 s) — pior que os "até 30 s" do documento (que já contava o NOTIFY
 * como caminho rápido), mas no MESMO espírito, e aceitável pelo mesmo motivo: nenhum dos campos aqui é
 * dinheiro (G3 é geografia/Mapbox, não gateway de pagamento). Ligar NOTIFY é possível depois (reaproveitando
 * o canal `settings_changed` que a 0042 já publica), mas fica para uma rodada futura.
 *
 * Nunca lança: falha ao consultar o banco mantém o ÚLTIMO snapshot bom conhecido (nunca derruba as rotas por
 * uma falha momentânea) — mesmo espírito de `operations-settings-seed.ts`.
 */
import type { Pool } from 'pg';
import { createMapboxProvider, type GeoProvider } from './mapbox.js';
import type { DirectionsProfile, GeoConfig } from './geo-config.js';
import { decryptSecret } from './secret-box.js';
import { GEO_TOKEN_AAD } from './operations-settings-seed.js';
import { findGeoProviderSettings, type GeoProviderSettingsRow } from '../repositories/operations-settings-repository.js';

export interface GeoRuntimeSnapshot {
  readonly config: GeoConfig;
  /** `null` = sem token legível (ausente ou que não decifra) — as rotas tratam como "sem Mapbox", igual ao boot. */
  readonly provider: GeoProvider | null;
}

export interface GeoRuntime {
  /** Snapshot atual — pode consultar o banco se o cache local venceu (nunca mais que `pollMs` de defasagem). */
  current(): Promise<GeoRuntimeSnapshot>;
}

export interface GeoRuntimeLog {
  warn(obj: Record<string, unknown>): void;
}

export interface CreateGeoRuntimeOptions {
  readonly pool: Pool;
  readonly encryptionKey: Buffer | null;
  /** O que `lib/geo-config.ts#loadGeoConfig` deu no boot — usado quando o banco falha e para os campos que
   * CONTINUAM do ambiente por decisão do documento (§1.2): `quoteSigningSecret` (Q2), `allowTestFares` (Q3)
   * e `routesIpRateLimitMax` (registrado no plugin de rate limit no boot — "pouco ganho" em tornar vivo). */
  readonly fallback: GeoRuntimeSnapshot;
  readonly log: GeoRuntimeLog;
  readonly pollMs?: number;
  readonly now?: () => number;
}

function normalizeProfile(value: string): DirectionsProfile {
  return value === 'driving' ? 'driving' : 'driving-traffic';
}

function rowToConfig(row: GeoProviderSettingsRow, fallback: GeoConfig, token: string | null): GeoConfig {
  return {
    mapboxToken: token,
    quoteSigningSecret: fallback.quoteSigningSecret,
    allowTestFares: fallback.allowTestFares,
    searchCacheTtlMs: row.cacheTtlSeconds * 1000,
    searchPerMinute: row.searchPerMinute,
    searchPerDay: row.searchPerDay,
    reversePerMinute: row.reversePerMinute,
    reversePerDay: row.reversePerDay,
    quotesPerMinute: row.quotesPerMinute,
    quotesPerDay: row.quotesPerDay,
    quoteSupplyProbePerMinute: row.quoteSupplyProbePerMinute,
    dailyBudget: { geocoding: row.dailyBudgetGeocoding, searchbox: row.dailyBudgetSearchbox, reverse: row.dailyBudgetReverse, directions: row.dailyBudgetDirections },
    routesIpRateLimitMax: fallback.routesIpRateLimitMax,
    mapboxTimeoutMs: row.timeoutMs,
    directionsProfile: normalizeProfile(row.directionsProfile),
  };
}

export function createGeoRuntime(options: CreateGeoRuntimeOptions): GeoRuntime {
  const pollMs = options.pollMs ?? 15_000;
  const now = options.now ?? Date.now;

  let snapshot: GeoRuntimeSnapshot = options.fallback;
  let configVersion: string | null = null;
  let checkedAt = -Infinity;
  // Serializa checagens concorrentes (várias requisições batendo o TTL ao mesmo tempo): só a primeira consulta o banco.
  let inFlight: Promise<void> | null = null;

  async function refresh(): Promise<void> {
    let row: GeoProviderSettingsRow;
    try {
      row = await findGeoProviderSettings(options.pool);
    } catch (err) {
      options.log.warn({ event: 'geo_runtime_refresh_failed', message: err instanceof Error ? err.message : String(err) });
      return;
    }
    if (row.configVersion === configVersion) return; // nada mudou desde a última leitura: mantém o provedor (e o cache interno dele) de pé

    let token: string | null = null;
    if (row.serverTokenEnc !== null) {
      if (!options.encryptionKey) {
        options.log.warn({ event: 'geo_runtime_token_unreadable', reason: 'encryption_key_missing' });
      } else {
        try {
          token = decryptSecret(row.serverTokenEnc, options.encryptionKey, GEO_TOKEN_AAD);
        } catch {
          options.log.warn({ event: 'geo_runtime_token_unreadable', reason: 'decrypt_failed' });
        }
      }
    }

    const config = rowToConfig(row, snapshot.config, token);
    const provider = token ? createMapboxProvider({ token, profile: config.directionsProfile, timeoutMs: config.mapboxTimeoutMs }) : null;
    snapshot = { config, provider };
    configVersion = row.configVersion;
  }

  return {
    async current() {
      if (now() - checkedAt >= pollMs) {
        checkedAt = now();
        if (!inFlight) inFlight = refresh().finally(() => { inFlight = null; });
        await inFlight;
      }
      return snapshot;
    },
  };
}

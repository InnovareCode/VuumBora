/**
 * Concessão/revogação de categoria MODIFIER (motorista_mulher, pet) a um motorista específico — PG-03/CD-02
 * (`docs/itens-abertos.md` bloco 3). Camadas: rota (`admin-driver-category-route.ts`, forma) → este serviço
 * (regra + auditoria) → `repositories/driver-category-repository.ts` (SQL).
 *
 * Decisão de produto (ver também o cabeçalho da migração 0047, onde o gatilho aplica a mesma regra):
 *  - Quem concede/revoga: papel `dono`/`operacao` (mesma matriz de `driver-applications`). SEM step-up —
 *    é decisão de CASO (um motorista), não mutação de configuração (único gênero que exige reautenticação
 *    neste projeto: SMTP, despacho, categorias GLOBAIS, geografia, armazenamento).
 *  - Revogável: sempre.
 *  - Corrida em andamento: NUNCA afetada pela revogação — só a PRÓXIMA busca de candidatos do despacho
 *    para de considerar o motorista para esta categoria.
 *  - Idempotência por RESULTADO, não só por chave: conceder uma categoria já `active` é 200 de novo (sem
 *    auditoria nova); revogar uma categoria que já não está `active` (inclusive nunca candidatada) também é
 *    200 — mesmo espírito de `clearFavoriteDriver` (`relation-service.ts`: "já sem favorito também é
 *    sucesso"). `Idempotency-Key` ainda importa: evita duas linhas de auditoria para a MESMA chamada
 *    retransmitida (rede caindo, retry do app), e o `UPDATE`/`UPSERT` do repositório é quem decide atomicamente
 *    se a chamada TROCOU o estado — só nesse caso grava `admin_audit_log`.
 */
import type { Pool } from 'pg';
import { insertAuditLog } from '../repositories/admin-audit-repository.js';
import {
  findDriverCategoryDecisionState,
  grantDriverCategory,
  listDriverCategoryEligibility,
  revokeDriverCategory,
  type DriverCategoryEligibilityItem,
} from '../repositories/driver-category-repository.js';
import { findDriver } from '../repositories/driver-repository.js';
import { findRideCategoryForAdmin } from '../repositories/ride-categories-admin-repository.js';

export interface AuditContext {
  readonly adminId: string;
  readonly ipAddress: string | null;
}

export interface DecisionContext extends AuditContext {
  readonly idempotencyKey: string;
}

export type ListDriverCategoriesOutcome =
  | { readonly kind: 'ok'; readonly items: readonly DriverCategoryEligibilityItem[] }
  | { readonly kind: 'driver_not_found' };

/** Toda categoria MODIFIER com o status deste motorista (`null` = nunca candidatado/concedido). Audita a leitura. */
export async function listDriverCategoriesForAdmin(pool: Pool, driverId: string, audit: AuditContext): Promise<ListDriverCategoriesOutcome> {
  const driver = await findDriver(pool, driverId);
  if (!driver) return { kind: 'driver_not_found' };

  const items = await listDriverCategoryEligibility(pool, driverId);
  await insertAuditLog(pool, { adminId: audit.adminId, action: 'driver_category.listed', targetType: 'driver', targetId: driverId, after: { resultCount: items.length }, ipAddress: audit.ipAddress });
  return { kind: 'ok', items };
}

export interface DriverCategoryDecisionResult {
  readonly categorySlug: string;
  readonly status: 'active' | 'revoked';
  readonly decidedAt: string;
}

export type DriverCategoryActionOutcome =
  | { readonly kind: 'ok'; readonly data: DriverCategoryDecisionResult }
  | { readonly kind: 'invalid_category' }
  | { readonly kind: 'driver_not_found' }
  | { readonly kind: 'driver_not_approved' };

/** Categoria precisa existir e ser MODIFIER — o gatilho (0047) recusaria do mesmo jeito, mas aqui é um 400 legível, não um 503 de erro de banco não traduzido. */
async function assertGrantableCategory(pool: Pool, categorySlug: string): Promise<boolean> {
  const category = await findRideCategoryForAdmin(pool, categorySlug);
  return category !== null && category.kind === 'modifier';
}

export async function grantDriverCategoryForAdmin(pool: Pool, driverId: string, categorySlug: string, context: DecisionContext): Promise<DriverCategoryActionOutcome> {
  if (!(await assertGrantableCategory(pool, categorySlug))) return { kind: 'invalid_category' };

  const driver = await findDriver(pool, driverId);
  if (!driver) return { kind: 'driver_not_found' };
  // Defesa em profundidade: o gatilho (0047) recusa a MESMA coisa com 23514 — checar aqui devolve um 409
  // legível (`driver_not_approved`) em vez de deixar o erro de banco estourar como 503.
  if (driver.status !== 'approved') return { kind: 'driver_not_approved' };

  const applied = await grantDriverCategory(pool, { driverId, categorySlug, adminId: context.adminId, idempotencyKey: context.idempotencyKey });
  if (applied) {
    await insertAuditLog(pool, { adminId: context.adminId, action: 'driver_category.granted', targetType: 'driver', targetId: driverId, after: { categorySlug, status: 'active' }, ipAddress: context.ipAddress });
    return { kind: 'ok', data: { categorySlug, status: 'active', decidedAt: new Date(applied.reviewed_at).toISOString() } };
  }

  // 0 linhas afetadas só pode significar "já estava active" (a condição do WHERE do repositório é só essa,
  // e a categoria/motorista já foram validados acima) — idempotente por RESULTADO, sem auditoria nova.
  const state = await findDriverCategoryDecisionState(pool, driverId, categorySlug);
  return { kind: 'ok', data: { categorySlug, status: 'active', decidedAt: state?.reviewedAt ?? new Date().toISOString() } };
}

export async function revokeDriverCategoryForAdmin(pool: Pool, driverId: string, categorySlug: string, context: DecisionContext): Promise<DriverCategoryActionOutcome> {
  if (!(await assertGrantableCategory(pool, categorySlug))) return { kind: 'invalid_category' };

  const driver = await findDriver(pool, driverId);
  if (!driver) return { kind: 'driver_not_found' };

  const applied = await revokeDriverCategory(pool, { driverId, categorySlug, adminId: context.adminId, idempotencyKey: context.idempotencyKey });
  if (applied) {
    await insertAuditLog(pool, { adminId: context.adminId, action: 'driver_category.revoked', targetType: 'driver', targetId: driverId, after: { categorySlug, status: 'revoked' }, ipAddress: context.ipAddress });
    return { kind: 'ok', data: { categorySlug, status: 'revoked', decidedAt: new Date(applied.reviewed_at).toISOString() } };
  }

  // 0 linhas afetadas: já não estava `active` (nunca candidatado, pending, rejected ou já revoked) — mesmo
  // efeito prático de "revogado", sem auditoria nova (nada mudou de verdade).
  const state = await findDriverCategoryDecisionState(pool, driverId, categorySlug);
  return { kind: 'ok', data: { categorySlug, status: 'revoked', decidedAt: state?.reviewedAt ?? new Date().toISOString() } };
}

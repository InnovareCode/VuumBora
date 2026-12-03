/**
 * Enumerador de rotas do app REAL, pelo `onRoute` de `buildApp` (inclusive os contextos
 * encapsulados, que herdam o hook) — extraído de `test/consent-gate-coverage.test.ts` (B-2) para
 * ser reaproveitado por `test/consent-gate-coverage.test.ts` E por `scripts/route-coverage-gate.ts`
 * (portão de cobertura de integração). NÃO crie um segundo enumerador: os dois portões precisam
 * enxergar exatamente a mesma lista de rotas, ou um deles mente.
 */
import type { FastifyInstance, onRouteHookHandler } from 'fastify';

export const ADMIN_PREFIX = '/v1/admin';

/** Fases em que uma função pode autenticar a requisição, na ordem em que o Fastify as roda. */
export const HOOK_PHASES = ['onRequest', 'preParsing', 'preValidation', 'preHandler'] as const;

export interface RouteFacts {
  /** "MÉTODO caminho completo (com o prefixo do contexto)" — a mesma chave usada pelo registro de acerto por efeito. */
  readonly key: string;
  /** Nomes das funções de hook de ROTA (`onRequest`, `preParsing`, `preValidation`, `preHandler`), na ordem do ciclo de vida. */
  readonly handlers: readonly string[];
  /**
   * Resultado da sondagem SEM sessão do B-2 (`consent-gate-coverage.test.ts`): a recusa de `requireAccount` apareceu?
   * `undefined` = rota não sondada. Campo só preenchido por aquele teste; o portão de cobertura de integração não usa.
   */
  refusesWithoutSession?: boolean | undefined;
}

/** `onRoute` que anota cada rota do app (e dos contextos encapsulados) com os nomes dos hooks da própria rota. */
export function createRouteCollector(): { readonly routes: RouteFacts[]; readonly onRoute: onRouteHookHandler } {
  const routes: RouteFacts[] = [];
  const onRoute: onRouteHookHandler = (route) => {
    const options = route as unknown as Record<string, unknown>;
    const handlers: string[] = [];
    for (const phase of HOOK_PHASES) {
      for (const hook of ([] as unknown[]).concat(options[phase] ?? [])) handlers.push(typeof hook === 'function' ? hook.name : '?');
    }
    for (const method of ([] as string[]).concat(route.method)) {
      // HEAD é criado sozinho para cada GET, e OPTIONS é o preflight do CORS: nenhum dos dois é uma rota da aplicação.
      if (method === 'HEAD' || method === 'OPTIONS') continue;
      routes.push({ key: `${method} ${route.url}`, handlers });
    }
  };
  return { routes, onRoute };
}

export const isAdminPath = (path: string): boolean => path === ADMIN_PREFIX || path.startsWith(`${ADMIN_PREFIX}/`);

/** Constrói o app real só para ENUMERAR rotas (nunca injeta requisição): usado pelos dois portões. */
export async function enumerateRealRoutes(buildApp: (options: { onRoute: onRouteHookHandler }) => Promise<FastifyInstance>): Promise<RouteFacts[]> {
  const collector = createRouteCollector();
  const app = await buildApp({ onRoute: collector.onRoute });
  await app.ready();
  await app.close();
  return collector.routes;
}

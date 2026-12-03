#!/usr/bin/env -S node --import tsx
/**
 * Portão de cobertura de integração — a falha que apareceu CINCO vezes em 03/12/2026: regra escrita
 * no plano, tabela no banco, tipo no contrato — e a rota ausente, ou presente com teste que fabrica o
 * estado por SQL em vez de percorrer o caminho pela porta da frente (duas instâncias vividas nesta
 * mesma sessão: as rotas de avaliação/favorito/SOS que não existiam, e o `acceptOffer` que não
 * transicionava).
 *
 * O QUE PROVA: toda rota registrada no app real recebeu, em ALGUM arquivo da suíte, pelo menos UMA
 * requisição HTTP real (gravada por `src/lib/route-coverage-log.ts`, ligado só em NODE_ENV=test) que
 * CASOU com ela. Isto é mais difícil de enganar que grep de caminho no texto do teste: não importa
 * COMO o teste chama a rota (`app.inject`, cliente HTTP real, WebSocket) nem em qual arquivo — só que
 * a porta da frente (o roteador do Fastify) tenha sido de fato atravessada.
 *
 * O QUE NÃO PROVA (limitação registrada, não um bug): que o ESTADO anterior à chamada também veio da
 * porta da frente. Um teste pode fabricar a corrida em `driver_assigned` por SQL e só então bater em
 * `POST /v1/driver/offers/:id/accept` por HTTP — a rota aparece "cobertura", mas o passo que deveria
 * levar a `driver_assigned` nunca foi exercitado. Isto pede OUTRA defesa (não cabe num portão por
 * rota): o teste "quem-valida-o-que" de cada fatia nova.
 *
 * A COMPARAÇÃO em si (pura, sem I/O) mora em `test/helpers/route-coverage-check.ts`, testada com
 * rotas sintéticas em `test/route-coverage-gate.test.ts` — este arquivo só faz a parte de I/O: builda
 * o app real SÓ para enumerar rotas (`enumerateRealRoutes`, que nunca injeta requisição nem toca o
 * banco), lê o arquivo de acertos gravado pela suíte e lê `test/route-coverage-baseline.ts`.
 *
 * COMO RODA: `package.json` encadeia reset (`pretest`) → suíte inteira (`test`, `node --test`) →
 * este script (`posttest`). Roda com `tsx`, igual aos testes (não compilado para `dist/`): importa
 * `test/helpers/*` e `src/app.ts` direto da fonte — nunca em produção.
 */
// ESTES DOIS IMPORTS VÊM PRIMEIRO, e a ordem entre eles importa (`auth-env` antes de `setup`, como
// em todo teste): eles fixam o ambiente ANTES de `src/env.ts` carregar. Sem isso o portão enumera um
// app DIFERENTE do que a suíte exercitou — sem AUTH_PEPPER/AUTH_JWT_SECRET a API sobe fail-closed e
// registra curingas (`GET /v1/auth/*`, `/v1/driver/*`…) no lugar das rotas reais, e o portão reprova
// 13 rotas que ninguém poderia ter exercitado. Na máquina de quem desenvolve isso NÃO aparece, porque
// o `apps/api/.env` entrega os segredos; no CI não existe `.env` — foi exatamente assim que a main
// ficou vermelha no 4e8d14c, com a suíte inteira verde (923/923) e só o `posttest` falhando.
import '../test/helpers/auth-env.js';
import '../test/helpers/setup.js';
import { buildApp } from '../src/app.js';
import { closePool } from '../src/db.js';
import { defaultRouteCoverageLogPath, readRouteCoverageHits } from '../src/lib/route-coverage-log.js';
import { checkRouteCoverage } from '../test/helpers/route-coverage-check.js';
import { enumerateRealRoutes } from '../test/helpers/route-inventory.js';
import { ROUTE_COVERAGE_BASELINE } from '../test/route-coverage-baseline.js';

/**
 * Teto TRAVADO do tamanho da linha de base — um número LITERAL, separado do `.size` do `Set` em
 * `test/route-coverage-baseline.ts` de propósito: acrescentar uma rota ali sem mexer aqui (ou
 * vice-versa) faz o portão falhar. Encolher (consertar uma rota antiga) NUNCA precisa subir este
 * número — só descer, quando alguém limpar a lista.
 */
const MAX_BASELINE_SIZE = 2;

async function main(): Promise<void> {
  const routes = await enumerateRealRoutes(buildApp);
  await closePool();

  const hits = readRouteCoverageHits(defaultRouteCoverageLogPath());
  if (hits.size === 0) {
    console.error(
      '[route-coverage-gate] o registro de acertos está vazio. Ou a suíte não rodou (rode "npm test", que já encadeia ' +
        'reset → suíte → este portão), ou nenhum teste bateu em NODE_ENV=test (test/helpers/setup.ts fixa isso no primeiro ' +
        'import de todo arquivo que monta o app real) — qualquer um dos dois é falha fechada, nunca um portão silenciosamente vazio.',
    );
    process.exitCode = 1;
    return;
  }

  const report = checkRouteCoverage(routes.map((route) => route.key), hits, ROUTE_COVERAGE_BASELINE, MAX_BASELINE_SIZE);

  if (report.paidOff.length > 0) {
    console.log(
      `[route-coverage-gate] aviso: ${report.paidOff.length} rota(s) da linha de base já têm cobertura de integração — ` +
        `remova de test/route-coverage-baseline.ts (e abaixe MAX_BASELINE_SIZE aqui) para a dívida encolher de verdade:\n` +
        report.paidOff.map((key) => `  - ${key}`).join('\n'),
    );
  }

  if (report.ok) {
    console.log(`[route-coverage-gate] ok — ${routes.length} rota(s) registrada(s), ${hits.size} chave(s) exercitada(s) por requisição HTTP real, nenhuma dívida nova.`);
    return;
  }

  const problems: string[] = [];
  if (report.baselineOverflow) {
    problems.push(
      `a linha de base cresceu: ${ROUTE_COVERAGE_BASELINE.size} rota(s) declarada(s) em test/route-coverage-baseline.ts contra o ` +
        `teto travado de ${MAX_BASELINE_SIZE} em scripts/route-coverage-gate.ts (MAX_BASELINE_SIZE). Dívida só pode encolher: se a rota ` +
        `nova REALMENTE precisa entrar na linha de base, isso é uma decisão explícita que exige abaixar este arquivo TAMBÉM — o normal ` +
        `é escrever o teste de integração da rota em vez disso.`,
    );
  }
  if (report.newDebt.length > 0) {
    problems.push(
      `${report.newDebt.length} rota(s) SEM teste de integração e FORA da linha de base (dívida nova — rota nova sem teste, ou teste ` +
        `que nunca chama a rota por HTTP real, não vale):\n` +
        report.newDebt.map((key) => `  - ${key}`).join('\n'),
    );
  }
  if (report.staleBaseline.length > 0) {
    problems.push(
      `${report.staleBaseline.length} entrada(s) de test/route-coverage-baseline.ts SEM rota correspondente (rota removida ou ` +
        `renomeada; ajuste a lista):\n` +
        report.staleBaseline.map((key) => `  - ${key}`).join('\n'),
    );
  }
  console.error(`[route-coverage-gate] FALHOU:\n\n${problems.join('\n\n')}`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`[route-coverage-gate] erro: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});

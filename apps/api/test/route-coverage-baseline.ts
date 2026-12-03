/**
 * LINHA DE BASE do portão de cobertura de integração (`scripts/route-coverage-gate.ts`): rotas que,
 * em 03/12/2026, NÃO têm nenhum teste que as alcance por requisição HTTP real (`app.inject` ou
 * cliente real contra o app — nunca chamada direta de serviço nem semeadura por SQL).
 *
 * Esta missão NÃO conserta estas rotas — só impede que a lista CRESÇA:
 *  - uma rota FORA desta lista sem cobertura FALHA o portão (dívida nova — a falha que apareceu
 *    cinco vezes em 03/12/2026: regra no plano, tabela no banco, tipo no contrato, rota sem teste);
 *  - uma rota DENTRO desta lista pode ganhar cobertura a qualquer momento; quando ganhar, REMOVA a
 *    entrada (o portão não limpa isto à força: a lista só apodrece para o lado de crescer);
 *  - o TAMANHO desta lista está travado em `scripts/route-coverage-gate.ts` (`MAX_BASELINE_SIZE`,
 *    um número literal, NESTE arquivo não): acrescentar uma rota aqui sem editar aquele número
 *    separadamente faz o portão falhar — e editar os dois juntos é o que deixa o crescimento visível
 *    em qualquer revisão de diff (o script NÃO pode, por desenho, distinguir uma rota nova escondida
 *    de uma correção legítima; o que ele garante é que a mudança nunca passe silenciosa).
 */
export const ROUTE_COVERAGE_BASELINE: ReadonlySet<string> = new Set<string>([
  // Achadas ao LIGAR o portão (03/12/2026, suíte real: 910 testes, 0 falhas): só `POST .../approve` e
  // `.../reject` têm teste de integração (`test/admin-driver-application-decision.test.ts`); a LEITURA
  // nunca foi exercitada por HTTP real — nem a lista (essa tem, em `test/log-sanitization.test.ts`).
  'GET /v1/admin/driver-applications/summary',
  'GET /v1/admin/driver-applications/:id',
]);

---
name: project_route_coverage_gate
description: Portão que falha quando uma rota do apps/api fica sem teste de integração HTTP real (03/12/2026) — desenho, achados reais e limitação conhecida
metadata:
  type: project
---

Construído em 03/12/2026 para a falha que se repetiu CINCO vezes no mesmo dia: regra no plano,
tabela no banco, tipo no contrato — e a rota ausente, ou só testada por SQL/chamada direta de
serviço, nunca pela porta da frente (HTTP real). Duas instâncias vividas na mesma sessão:
[[project_m5_c11_c12_avaliacao_favorito_sos_compartilhar]] (rota ausente) e
[[project_dispatch_accept_driver_en_route_bug]] (transição não testada pela rota).

**Desenho**: registro por EFEITO, não por grep de texto do teste.
- `apps/api/src/lib/route-coverage-log.ts`: `recordRouteHit`, caminho fixo em `os.tmpdir()` (nunca no
  repo), calculado de forma INDEPENDENTE em 3 pontos (nunca por variável de ambiente entre
  processos, porque `node --test` isola um processo por arquivo).
- `apps/api/src/app.ts`: hook `onResponse` na RAIZ (antes de qualquer `register`), ligado só quando
  `env.NODE_ENV === 'test'` — zero custo/risco em produção.
- `apps/api/test/helpers/route-inventory.ts`: o enumerador de rotas (`createRouteCollector`,
  `isAdminPath`) foi EXTRAÍDO de `consent-gate-coverage.test.ts` (B-2) para os dois portões
  reaproveitarem o mesmo inventário — nunca dois enumeradores concorrentes.
- `apps/api/test/helpers/route-coverage-check.ts`: a comparação pura (`checkRouteCoverage`), testada
  com rotas sintéticas em `test/route-coverage-gate.test.ts` (controle negativo, mesmo padrão do B-2).
- `apps/api/scripts/route-coverage-gate.ts`: a parte de I/O (builda o app SÓ para enumerar — nunca
  injeta requisição, nunca toca o banco de verdade — lê o log de acertos, lê a baseline).
- `apps/api/test/route-coverage-baseline.ts`: lista EXPLÍCITA de rotas sem teste hoje. O teto
  (`MAX_BASELINE_SIZE`) mora em OUTRO arquivo (`route-coverage-gate.ts`), de propósito: crescer a
  lista sem também editar o teto falha o portão — o script não pode distinguir uma rota nova
  escondida de uma correção legítima, só pode tornar a mudança visível no diff.
- `package.json`: `pretest` (reseta o log) → `test` (suíte roda, grava acertos) → `posttest` (lê e
  compara). Rodam só com `npm test`/`npm run test` — ligado à suíte da API, não ao `check` da raiz
  (que não tem banco; a suíte inteira já depende de Postgres, então o custo é o mesmo).

**Achado real ao ligar o portão** (suíte de 910 testes, 0 falhas): exatamente 2 rotas nunca tiveram
teste de integração HTTP — `GET /v1/admin/driver-applications/summary` e
`GET /v1/admin/driver-applications/:id` (só `POST .../approve` e `.../reject` tinham; a LISTA tinha,
a leitura não). Foram para a baseline, não corrigidas nesta missão.

**Limitação conhecida, registrada no cabeçalho do script**: o portão prova que a rota foi alcançada
por uma requisição HTTP real EM ALGUM teste — não prova que o ESTADO anterior à chamada também veio
da porta da frente. Um teste pode fabricar `driver_assigned` por SQL e só então bater em
`POST /v1/driver/offers/:id/accept` por HTTP: a rota aparece "coberta", mas o passo que deveria levar
a `driver_assigned` nunca foi exercitado. Isso é outra defesa (não cabe num portão por rota): revisão
"quem-valida-o-que" de cada fatia nova. Além disso, uma sondagem genérica (como a de
`consent-gate-coverage.test.ts`, que bate em TODA rota com Bearer inválido só para testar 401) já
conta como "cobertura" — o bar é deliberadamente grosso (detecta rota ausente/nunca chamada por
HTTP), não fino (não prova profundidade do teste).

**Armadilha de depuração vivida nesta missão**: criar um arquivo `*.test.ts` novo enquanto um
`npm test` já está rodando em segundo plano não o inclui nessa execução — `node --test` com glob
expande a lista de arquivos UMA vez, no início do processo. Parece um bug de Windows/Node, não é:
é só timing. Sempre criar os arquivos de teste ANTES de disparar a suíte que deveria cobri-los.

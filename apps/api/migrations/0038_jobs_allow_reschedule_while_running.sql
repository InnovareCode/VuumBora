-- Bug real (achado pelo arnês de carga da Íris medindo 200 corridas reais, ~19 delas `failed` 180 s
-- depois COM MOTORISTA LIVRE): `dispatch-job.ts` reagenda o PRÓPRIO trabalho `dispatch` em três pontos (sem
-- candidato, favorito sem fila normal, conflito de oferta) e `expire-job.ts` reagenda `dispatch` depois de
-- expirar uma oferta — em TODOS os casos, via `enqueueJob`/`enqueueOrRescheduleJob` (`jobs/queue.ts`)
-- rodando DENTRO da mesma transação que `claimAndRun` abriu para reivindicar o trabalho que está chamando.
--
-- `claimAndRun` só marca `status = 'done'` DEPOIS do handler retornar (`jobs/queue.ts`, perto da linha
-- 129) — durante a execução a linha continua `status = 'pending'`, só com `locked_at` preenchido. O índice
-- único parcial da 0027 (`jobs_one_pending_per_trip_kind`, `UNIQUE (kind, trip_id) WHERE status =
-- 'pending'`) não distingue "pendente esperando" de "pendente em execução": o `ON CONFLICT ... DO NOTHING`
-- do reagendamento colide com O PRÓPRIO trabalho em andamento (mesmo `kind`, mesmo `trip_id`) e descarta o
-- reagendamento SEM erro, sem log — o handler nem confere o `id` nulo que volta.
--
-- ---------- Por que NÃO basta trocar para `enqueueOrRescheduleJob` (DO UPDATE) ----------
-- Essa troca parece a correção óbvia e NÃO resolve: o conflito do `ON CONFLICT` seria com a MESMA LINHA que
-- está rodando (mesmo `id` — `DO UPDATE` atualiza a linha existente, nunca insere outra). `claimAndRun`
-- captura `row.id` ANTES de chamar o handler e, ao terminar, roda `UPDATE jobs SET status = 'done' ...
-- WHERE id = $1` com esse `id` capturado — ou seja, marcaria `done` exatamente a linha que o `DO UPDATE`
-- acabou de reagendar para o futuro, apagando o reagendamento do mesmo jeito. Troca de `DO NOTHING` por
-- `DO UPDATE` move o bug, não o resolve (confirmado por teste antes de escolher a correção abaixo).
--
-- ---------- A correção ----------
-- O índice único deixa de olhar só `status = 'pending'` e passa a exigir também `locked_at IS NULL` — ou
-- seja, "pendente E LIVRE" (nunca reivindicado por um `claimAndRun` em andamento). Enquanto o trabalho
-- original está rodando (`locked_at` preenchido pela própria `claimAndRun`, dentro da MESMA transação até
-- o COMMIT), ele some do universo do índice: um reagendamento do MESMO tipo/corrida nessa janela passa a
-- criar uma LINHA NOVA (livre, `locked_at IS NULL`) em vez de colidir com a que está em voo. Quando o
-- handler termina, `claimAndRun` marca a linha ORIGINAL — pelo `id` capturado na reivindicação, nunca pelo
-- par (kind, trip_id) — como `done`; a linha nova (reagendamento) nunca é tocada por esse UPDATE. Dentro da
-- MESMA transação as duas linhas convivem (a segunda só fica visível para OUTRAS conexões no COMMIT,
-- mesmo mecanismo de N12) — no estado final, só a linha nova sobra `pending`.
--
-- A invariante do plano ("nunca dois trabalhos do mesmo tipo pendentes E LIVRES para a mesma corrida")
-- continua de pé — só passa a admitir, pelo tempo de UMA transação, uma linha em voo (travada) junto de uma
-- livre (o próximo prazo), que é exatamente o que o reagendamento precisa para não se perder.
--
-- `enqueueJob`/`enqueueOrRescheduleJob` (`jobs/queue.ts`) precisam declarar o MESMO predicado no
-- `ON CONFLICT` para o Postgres achar este índice como árbitro — mudar só o índice sem mudar as duas
-- funções quebraria o `INSERT` (42P10, nenhum índice único casa a especificação de conflito) em vez de
-- aplicar o fluxo acima. As duas mudam juntas nesta mesma entrega (`src/jobs/queue.ts`).
--
-- Renomeado de `jobs_one_pending_per_trip_kind` para `jobs_one_free_pending_per_trip_kind`: o nome velho
-- dizia "pendente" sem distinguir livre de em-execução, exatamente a premissa que causou o bug — o nome
-- novo é a invariante real.
--
-- Zero downtime visado, mas SEM `CONCURRENTLY`: cada migração desta base roda dentro de uma transação
-- (`src/migrate.ts`, BEGIN/COMMIT por arquivo — mesma nota já registrada na 0024) e `CREATE INDEX
-- CONCURRENTLY` não pode rodar dentro de um bloco de transação. `jobs` é tabela de fila operacional
-- pequena (trabalhos somem para `done`/`failed` rapidamente) — o `DROP INDEX` + `CREATE UNIQUE INDEX`
-- retém um lock de escrita breve, mesma classe de manutenção já aceita nesta base.
--
-- Reversão: docs/sql/rollback/0038_down.sql (reabre o bug de propósito, documentado).

DROP INDEX IF EXISTS jobs_one_pending_per_trip_kind;

-- Contrato duro do §3.2: "nunca há dois dispatch LIVRES da mesma corrida no ar" — vale para os três tipos
-- de trabalho. `locked_at IS NULL` é o que deixa o trabalho EM EXECUÇÃO (dentro da transação que o
-- reivindicou) fora do universo do índice — ver nota no topo do arquivo.
CREATE UNIQUE INDEX IF NOT EXISTS jobs_one_free_pending_per_trip_kind
    ON jobs (kind, trip_id) WHERE status = 'pending' AND locked_at IS NULL;

COMMENT ON TABLE jobs IS
    'Fila de trabalhos (N11). UNIQUE (kind, trip_id) WHERE pending AND locked_at IS NULL (0038): nunca dois do mesmo tipo LIVRES para a mesma corrida — um trabalho em execução (locked_at preenchido) pode coexistir, por uma transação, com o seu próprio reagendamento.';

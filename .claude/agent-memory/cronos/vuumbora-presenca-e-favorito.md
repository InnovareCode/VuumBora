---
name: vuumbora-presenca-e-favorito
description: Migrações 0028/0029 (presença/elegibilidade do motorista, favorito/avaliação/SOS/link — M5/C2) — CHECK invertido pego antes de commitar, convenção de delete_account() vs. gatilho em status, favorito é 1:1 não N:N
metadata:
  type: project
---

0028_create_driver_presence_and_eligibility.sql + 0029_create_favorite_rating_and_safety.sql
(docs/plano-m5.md §10, linhas 2 e 3). Rollback em docs/sql/rollback/0028_down.sql e 0029_down.sql.
Próximo número: 0030. Zero Postgres local nesta máquina — estas duas **não foram provadas em banco
real**, só lidas com atenção; é o CI que prova. Não repetir a afirmação "testei" sem rodar.

**Armadilha pega ANTES de comitar (vale guardar o padrão, não só o caso): CHECK com a implicação
invertida.** Escrevi `CONSTRAINT driver_online_state_reason_only_offline CHECK (online OR offline_reason
IS NULL)` querendo dizer "online implica motivo nulo" — mas isso traduz para o Postgres como "ou está
online, ou o motivo é nulo", ou seja, **exige que offline_reason seja nulo sempre que online = FALSE**,
exatamente o oposto do que eu queria (motivo só faz sentido estando OFFLINE). A forma certa de "A implica
B" em CHECK é `NOT A OR B`, não `A OR B`. Só percebi escrevendo o teste mentalmente (online=false,
offline_reason='missed_offers' deveria passar, e a fórmula errada rejeitava). **Teste de implicação em
CHECK: sempre substituir os dois casos "verdadeiro faz sentido" e os dois "deveria falhar" à mão antes de
seguir, não confiar na leitura em português do nome da constraint.**

**Convenção da casa para "saída da conta" que eu não conhecia até ler 0022/0025/0026 com atenção:
`delete_account()` é uma função ÚNICA, estendida por `CREATE OR REPLACE` a cada migração que precisa
reagir à exclusão — cada migração nova copia o corpo INTEIRO da versão anterior e acrescenta seu bloco (a
0025 fez isso em cima da 0022/0024).** Para NÃO precisar copiar o corpo gigante de novo (risco de
divergência/cópia errada), usei o padrão alternativo que a 0026 já tinha estabelecido para `fare_quotes`:
um gatilho `AFTER UPDATE OF status ON accounts` (ou `ON drivers`, aqui) que dispara **a partir do efeito**
(`status = 'deleted'`), não da causa (`delete_account()` em si) — funciona para QUALQUER caminho até
'deleted'/'suspended', incluindo `delete_account()`, sem tocar o corpo dela. Usei isso em 0028
(`drivers_offline_on_exit`, força offline + apaga presença + zera atributo sensível quando `drivers.status`
vira 'suspended'/'deleted') e em 0029 (`accounts_purge_favorite_driver`, apaga o favorito quando
`accounts.status` vira 'deleted' — cobre o lado passageiro E o lado motorista com UM gatilho só, porque
`driver_id` na tabela referencia `drivers.account_id`, que É `accounts.id`). **Ao testar isso, use
`SELECT delete_account($1,$2)` (o caminho real), não `UPDATE drivers SET status='deleted'` direto — a
0025 tem um gatilho (`drivers_deleted_requires_account_deleted`) que RECUSA `drivers.status='deleted'`
se a CONTA ainda não estiver 'deleted'. Tentei o caminho direto primeiro e o teste teria falhado por um
motivo que não é bug meu.**

**Decisão de modelagem que diverge do rascunho pré-M5:** `passenger_favorite_drivers` é **1:1 por
passageiro** (PK em `passenger_id`, não `(passenger_id, driver_id)`), não N:N como
`docs/plano-sistema-dados.md` (pré-M5) descrevia. Motivo: o contrato REAL já implementado em
`packages/api-client/src/passenger/types.ts` (`FavoriteDriverPort.get/set`) é singular — `set()`
sobrescreve, `get()` devolve um só, nunca uma lista. Peguei isso lendo o `mock-adapter.ts` (uma variável
`favoriteDriver`, não um array), não o plano antigo. **Lição: quando um rascunho de planejamento e um
contrato de tipos já implementado divergem, o contrato implementado é a fonte — o plano antigo só não foi
atualizado.**

**Suposição registrada, não confirmada pelo dono:** `trip_share_links.expires_at` default
`now() + 24h` é um TETO de segurança meu (número não veio de nenhum documento) — a validade real do link
é "a corrida ainda não é terminal" (conferido pela API na leitura, não por este timestamp). Se 24h for
curto/longo demais para alguma corrida real, é só mudar o DEFAULT, não a estrutura.

**Padrão de teste reusado dos dois lados (pedido explícito desta fatia) para o favorito:** teste negativo
(INSERT sem corrida completed → 23514) e teste positivo (INSERT com corrida completed → passa) no MESMO
gatilho `passenger_favorite_drivers_guard`; ver `apps/api/test/favorite-rating-safety-db.test.ts`.

**UNLOGGED conferida "pelo catálogo, não pelo SQL que eu escrevi" (pedido do Atlas) — como fazer isso em
CI, já que não há Postgres local:** `SELECT relpersistence FROM pg_class WHERE relname = 'driver_presence'`
deve vir `'u'` (não `'p'`). Não basta ler o `CREATE UNLOGGED TABLE` no arquivo — é exatamente o tipo de
coisa que uma migração antiga (ou um `CREATE OR REPLACE`/`ALTER TABLE` futuro descuidado) pode silenciosamente
desfazer sem ningém notar lendo só o SQL novo.

Ver [[vuumbora-nucleo-corrida]] (0027, mesmo módulo/fatia) e [[vuumbora-documentos-motorista]] (0024/0025,
`driver_availability_blockers()`/`drivers_deleted_requires_account_deleted`, reusados aqui).

---
name: feedback-gatilho-imutavel-bloqueia-a-propria-restauracao-do-teste
description: Um gatilho que torna uma coluna imutável depois de setada (ex. ride_categories_guard, D-08/D-09) bloqueia IGUALMENTE a tentativa do próprio teste de desfazer a mutação no after() — o reset "snapshot antes, UPDATE de volta depois" quebra com o MESMO erro (42501) que a regra de negócio existe para dar. Checar sempre que um teste de integração escrever numa coluna protegida por gatilho de imutabilidade e precisar devolvê-la ao estado anterior.
metadata:
  type: feedback
---

**Causa raiz:** `admin-operations-settings-route.test.ts` concede a liberação jurídica de `pet`
(`legal_cleared_at`/`legal_cleared_by`) via `POST /settings/categories/pet` (D-08/D-09) para provar que o
fluxo funciona — e, como a tabela `ride_categories` é COMPARTILHADA pela suíte inteira (sem `TRUNCATE`
entre arquivos: `npm test` roda tudo no mesmo processo/banco), o `after()` deste arquivo tentava devolver
`legal_cleared_at`/`legal_cleared_by` a `NULL` com um `UPDATE` comum. Isso falhou com `42501
ride_categories: liberação jurídica já concedida é definitiva` — o MESMO gatilho (`ride_categories_guard`,
0040) que a funcionalidade exige dispara por IGUAL contra o próprio teste tentando desfazer o que fez,
porque a regra (`NEW.legal_cleared_at IS DISTINCT FROM OLD.legal_cleared_at` com `OLD` não nulo ⇒ recusa)
não distingue "conceder de novo" de "reverter" — e não checa papel nesse ramo (só checa papel ao CONCEDER
pela primeira vez). O sintoma apareceu só ao rodar a SUÍTE INTEIRA (`npm test`), não ao rodar o arquivo
isolado — 4 arquivos que vêm depois, alfabeticamente, e leem `ride_categories` esperando o estado seedado
pela migração, quebraram.

**Correção:** a restauração de uma coluna assim precisa desligar o gatilho, escrever, religar — sempre os
dois, mesmo se a escrita falhar (`try/finally`), porque deixar o gatilho desligado para o resto da suíte é
pior que o problema que isto resolve:
```ts
const client = await pool.connect();
try {
  await client.query('ALTER TABLE ride_categories DISABLE TRIGGER ride_categories_guard');
  try { /* UPDATE de volta ao snapshot aqui */ } finally {
    await client.query('ALTER TABLE ride_categories ENABLE TRIGGER ride_categories_guard');
  }
} finally { client.release(); }
```
Ver `test/admin-operations-settings-route.test.ts::restoreRideCategories`.

**Como evitar a próxima vez:** antes de escrever um teste de integração que muta uma coluna protegida por
regra de imutabilidade (procurar `IS DISTINCT FROM` + `RAISE EXCEPTION ... 42501` nas migrações da tabela),
decidir ANTES como vai limpar depois — ou (a) fazer a mutação dentro de uma transação que sempre dá
ROLLBACK (padrão `inOwnerTx` já usado em `geo-fare-db.test.ts`, mais simples quando serve), ou (b) se o
teste precisa passar pela ROTA HTTP de verdade (que `inOwnerTx` não cobre, porque a rota abre a própria
transação), desligar/religar o gatilho no `after()` como acima. E sempre rodar `npm test` (a suíte inteira)
antes de fechar a tarefa — rodar só o arquivo novo isolado escondeu este achado, porque ele nasceu da
INTERAÇÃO com outros arquivos, não do próprio arquivo.

---
name: feedback-concorrencia-otimista-timestamp-sem-coluna-propria
description: Mesma causa raiz de [[feedback-cursor-pagination-timestamp-precision]] (JS Date trunca timestamptz do Postgres de microssegundo para milissegundo), mas em concorrência otimista (expectedConfigVersion) em tabela SEM coluna config_version própria — comparar updated_at bruto SEMPRE dá 409 falso. Checar sempre que "expectedConfigVersion"/"updatedAt" for a única defesa contra escrita concorrente numa tabela que só tem updated_at (sem bigint de versão).
metadata:
  type: feedback
---

**Causa raiz:** `ride_categories` (migração 0040, painel de configuração operacional) não tem coluna
`config_version` (diferente de `dispatch_settings`/0039, `geo_provider_settings`/0042,
`document_storage_settings`/0043, que têm todas um `BIGINT` incrementado por gatilho). A tentação óbvia foi
usar `updated_at` (TIMESTAMPTZ, carimbado por gatilho) como o valor de concorrência otimista: ler
`updated_at`, devolver pro cliente, cliente ecoa de volta como `expectedConfigVersion`, `UPDATE ... WHERE
updated_at = $N`. Isso NUNCA bate: o driver `pg` (sem `setTypeParser` custom neste projeto) converte
`timestamptz` para `Date` do JS ao LER, truncando os microssegundos que o `now()`/gatilho grava. Ao
serializar essa `Date` de volta pro JSON (`reply.send`), o ISO sai só com milissegundo. O cliente devolve
esse valor truncado; o `WHERE updated_at = $N` compara contra o valor REAL (com microssegundo) e nunca
casa — **toda primeira tentativa de salvar com o `expectedConfigVersion` correto já dá `409
config_conflict`**, mesmo sem nenhuma concorrência real. Provado direto no Postgres (não só lendo o
código): ler `updated_at`, devolver `.toISOString()`, tentar `UPDATE ... WHERE updated_at = $2` com esse
valor — `rowCount: 0`.

**Correção:** não inventar uma convenção de timestamp só para esta tabela. Em vez disso, CALCULAR um
`config_version` opaco a partir de `updated_at` em microssegundos de época, como expressão SQL reusada
tanto na leitura quanto na comparação: `(trunc(extract(epoch FROM updated_at) * 1000000))::bigint AS
config_version` — e a mesma expressão no `WHERE`. Isso faz a tabela sem coluna própria falar o MESMO
contrato (`configVersion`/`expectedConfigVersion` como bigint-texto opaco, que o driver `pg` já devolve
como string sem perda) que as outras três, sem nenhuma camada acima (serviço, rota, zod) precisar saber
que a coluna é calculada. Ver `apps/api/src/repositories/ride-categories-admin-repository.ts`
(`CONFIG_VERSION_EXPR`).

**Como evitar a próxima vez:** qualquer "ler timestamp agora, devolver depois para provar que não mudou"
(concorrência otimista OU paginação, [[feedback-cursor-pagination-timestamp-precision]]) é sempre esse bug
em potencial. Ou (a) use uma coluna de versão numérica de verdade (ideal, nasce na migração), ou (b) se a
tabela já existe sem ela, calcule um valor sem perda (bigint de microssegundos, nunca `Date`/ISO truncado)
e use a MESMA expressão nos dois lados da comparação. E sempre teste escrevendo com o `expectedConfigVersion`
que a própria rota ACABOU de devolver no GET anterior — é exatamente o caso de "primeira tentativa, sem
concorrência nenhuma" que não aparece se o teste só checa "versão velha dá 409" sem nunca testar "versão
fresca dá 200".

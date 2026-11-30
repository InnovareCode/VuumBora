---
name: feedback-match-code-confidence-nao-prova-endereco
description: Mapbox Geocoding v6 match_code.confidence "high" pode vir de uma rua TROCADA — não valida geocodificação só por esse campo
metadata:
  type: feedback
---

**Causa raiz de um bug que eu mesmo cometi e corrigi na primeira versão do
script do F10:** usei `match_code.confidence` (`exact`/`high`) como critério
único de "endereço encontrado corretamente". Errado: `match_code` mede se a
resposta é consistente **internamente** (o número bate com a rua que ELA
devolveu), não se a rua devolvida é a que foi pedida. Provado com casos
reais: pedi `Rua Catavento, 190, Candelária` (rua que não existe no dado do
Mapbox para Natal) e recebi, com `confidence: "high"`, `Rua Candelaria 190,
Guarapés` — usou o nome do BAIRRO que eu tinha informado como se fosse a rua,
em bairro errado.

**Correção:** antes de aceitar um resultado, comparar o nome da rua (ou do
nome próprio, para POI) pedido contra o texto do resultado
(`full_address` + `name`) — ver `streetNameSanityCheck` em
`apps/api/scripts/geocoding-sample-natal.mjs`. Separar em duas palavras-chave
possíveis (segmento de rua vs. segmento de nome próprio) porque uma query
pode ter as duas (ex. "Hospital X, Av. Y, 123") e o serviço tem direito de
resolver só uma delas.

**Como evitar de novo:** qualquer teste/validação contra geocodificação que
use só o campo de "confiança" da própria API, sem comparar contra o texto
pedido, está sujeito a essa troca silenciosa. Vale para qualquer provedor de
geocoding, não só Mapbox — o padrão (interpolar/substituir sem avisar
claramente) é comum na categoria. Produto: nunca fixar coordenada sem o
usuário confirmar visualmente (pino arrastável + endereço mostrado).

Ver [[project-f10-mapbox-natal-e-postgis]].

---
name: project-g2g4-servidor-preco-busca-cotacao-qa
description: QA das fatias G2/G3/G4 no SERVIDOR (computeFare, /v1/geo/*, /v1/quotes) em dcb5eed, 27/11/2026 — APROVADO com ressalvas; a suíte não pega a regra do relógio do banco (2 mutantes vivos), histórico público com 6 números reais da Directions
metadata:
  type: project
---

Candidata `dcb5eed` (main), worktree limpa no caminho LONGO, Node 22, Postgres 18 isolado (5498), apagada no fim.

## Veredito: APROVADO com ressalvas
- Suíte da API sem `recorded.local.json` (como o CI): 709/709, só a amostra F10 pula (`# SKIP`).
- `computeFare` (domínio e espelho do servidor) contra referência própria (denominador 6.000.000, meio-para-cima por
  resto): 200.268 checagens, 0 falhas; acha casos onde float ingênuo perde o meio centavo (25 x 1,14 = 28,5) e o código acerta.
- Rotas por HTTP real, 145/145 (`scratchpad/iris-g2g4/rotas.mts`): ordem dos erros, 404 de outra conta igual ao de
  inexistente (inclusive VENCIDA), 409 pelo relógio do BANCO nos dois sentidos, 6 valores de ALLOW_TEST_FARES, sem token,
  teto global por motor, cache 0 por padrão, GPS 15/16 casas, NFC + controles de direção, ponta a ponta do api-client.

## Mutação (os 3 pontos pedidos + variantes)
Suíte MATA: teto desligado na rota, teto +1, filtro de account_id. Suíte NÃO MATA (95/95 nos arquivos de geo; rodar a
suíte inteira confirma): validade lida pelo relógio do app (M3a), emissão pelo relógio do app (M3b), `>=` → `>` (M3c).
O teste "vencida" envelhece a linha 301 s, então app e banco concordam. Minhas sondas matam M3a/M3b; M3c é equivalente.

## Ressalvas
- Histórico PÚBLICO (`fd1bf40`, empurrado): `synthetic.ts` tinha 6 distâncias/durações IDÊNTICAS à gravação real
  (8657.603 etc.); HEAD limpo (0 coordenada >= 5 casas, 0 texto longo da gravação). Decisão do dono/Atlas.
- Rótulo aceita U+2028/2029 (quebra de linha), soft hyphen, TAG (U+E0041), hangul filler, U+180E, FE0F, CGJ; teto de 200
  conta UTF-16 (101 emojis = 400) apesar do comentário "caracteres de verdade".
- Doc do M5 se contradiz: quote-service manda recomputar o HMAC; quote-signature diz comparar com a gravada.

Ver [[feedback-harness-g2g4]], [[project-g6-passageiro-geo-cotacao-qa]].

---
name: project-g6-passageiro-geo-cotacao-qa
description: QA da fatia G6 (P03-P06 do passageiro sobre o mock K0, 9f6f94c, 27/11/2026) — REPROVADO porque a recotação troca de categoria sozinha (P06 e P05); catálogo inteiro, preço P05→P10 e ponte provados; 5 mutantes mortos, o roteiro da Lyra deixa 3 vivos
metadata:
  type: project
---

Candidata `9f6f94c` (main), cópia limpa por worktree no caminho LONGO, apagada no fim.

## Veredito: REPROVADO (um bloqueio)

**Bloqueio:** `useRideRequestStore.refreshQuote` mantém a categoria só se ela ainda existir na cotação nova; senão
cai em `quotes[0]` **sem avisar**. Caminho real: P06 com VuumBora (R$ 25,76) → a categoria é desligada no servidor e a
cotação vence → "Solicitar" confere (409) → recota → o cartão vira **Conforto R$ 35,96** com o aviso só de
"O preço foi atualizado." → o segundo toque pede Conforto. Mesmo efeito no "Continuar" da P05 (preço vencido).
Contradiz o próprio comentário do `requestRide` ("nunca cai para outra categoria"). Prova: `validade.mjs` caso C.

## Provado por mim
- Catálogo: 10 códigos + network x 4 operações (busca, reverse, createQuotes, getQuote) = 44 combinações. Nenhuma
  `message` do servidor vaza; `fare_not_configured` nunca mostra "Tentar de novo" (P05 e P06, inclusive na recotação
  da P06); `unauthorized` sempre sai para /boas-vindas.
- Preço: recalculado de forma INDEPENDENTE (haversine x 1,3, 25 km/h, tarifa de teste do mock) = P05 = P06 = P07 =
  P10, dois destinos x duas categorias, Chromium e Firefox. "vale até" = emissão + 5 min.
- Validade por caminho real: `page.clock` +5:01 e `expireQuote` de todos os `quote-mock-N` (servidor venceu, aparelho não).
- Ponte: ligar `pet` só no mock NOVO → a corrida falha, não segue com outra categoria (controle com Conforto segue).
- 6 focos da P03 medidos por PIXEL (Tab → recorte → blur → conta pixels que viraram #FFCC00).
- Portão 19 entradas x 4 larguras (100 capturas + 100 sondas, rodada isolada, sem-rede real 6/6): zero geometria,
  contraste, truncamento, links. `semIndicadorDeFoco` 239 = falso negativo do anel "outside" (pixel confirma).
- Mutantes (todos mortos pelas minhas sondas): M1 ponte `[0]`, M2 anel dos atalhos, M3 recibo +190, M4 fnc vira
  "Tentar de novo", M5 pino usa o ponto da busca. **O roteiro da Lyra deixa vivos M1, M2 e M5.**

## Ressalvas (não bloqueiam)
Busca > 100 caracteres: campo sem teto, 400 invalid_body vira laço de "Tentar de novo". "Centralizar no meu local"
não relê a posição por 60 s (`maximumAge: 60_000`). check:sem-cifra pega 6 de 12 formas (vivas: número solto,
`R$ ` concatenado, soma `+190`, nome minúsculo, template, arquivo fora dos alvos). Rótulo x ação trocados em códigos
FORA do contrato na busca/pino ("Voltar ao início" que só repete a busca). P06 pagamentos com anel `outline:auto`
branco e o campo Destino da P04 sem anel amarelo (pré-existentes). P05 fnc a 320: explicação 21 px atrás do rodapé
em repouso (aparece rolando). Mapa da P05 desenhado girado (origem sempre em cima).

## Revalidação em `53aa4ee` (main, 27/11/2026)
Bloqueio corrigido e provado ao vivo (`reval.mjs`): categoria some → P06 NÃO pede, volta à P05 com "Essa categoria
não está mais disponível. Escolha outra.", nenhuma marcada, sem "preço atualizado"; escolher outra de propósito pede
com o preço dela. Regra pura `quoteSelection.ts` + `npm test -w @vuumbora/passenger` (7/7, no CI); mutante com o
comportamento antigo derruba 2 dos 7. Os 5 ajustes confirmados (teto 100 também ao colar e na origem; Centralizar com
`maximumAge 0`; fnc cabe a 320; rótulo "ainda não estamos operando"; check:sem-cifra mata os 12 + P07 da minha bateria,
mas 5 formas NOVAS seguem vivas — foi ajustado à bateria). Radio/aria-checked/radiogroup + Espaço OK; avatares 56/40.
"Continuar" sem categoria habilitado + alerta (role=alert, nó novo a cada toque): aceito. Resíduo: o aviso de
indisponível continua numa ROTA NOVA sem pré-seleção. Preço da rota do devSeed mudou 1 centavo por causa do
`computeFare` do fd1bf40 (domínio, fora da G6).

Roteiros em `scratchpad/iris-g6/` (lib-g6, catalogo, preco, validade, ponte, foco, borda, troca-p05).
Ver [[feedback-harness-g6]], [[project-portao-onda3-pedido-qa]].

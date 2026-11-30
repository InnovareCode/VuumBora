---
name: project-simulador-tarifa
description: Simulador de tarifa (decisão 7) em packages/domain/src/fare.ts + tools/simulador-tarifa — como a conta é feita, como a página HTML reaproveita o módulo real sem duplicar lógica, e os limites conhecidos
metadata:
  type: project
---

Trabalho de 22/11/2026 (pedido do Atlas, para calibrar a decisão 7 — `docs/decisoes-do-dono.md`
"Decisões do dono em 22/11/2026 (noite)" e `docs/plano-mestre.md` §6.1 linha 7). Zona:
`packages/domain` (só módulo novo + export aditivo) e `tools/simulador-tarifa`. Nada em `apps/*`.

**1. `packages/domain/src/fare.ts` — módulo novo, puro, pensado para ser reaproveitado pela
cotação real do M4 (não é "só do simulador"):**
- `calculateFare(rates, input)`: arredonda CADA componente (base/km/minuto) antes de somar — o
  total bate com a soma das linhas que a tela mostra, nunca uma conta "por baixo" que daria 1
  centavo de diferença do que está visível. `dynamicCents = round(subtotal * multiplier)`;
  `totalCents = max(dynamicCents, minimumFareCents)`. Lança `RangeError` em negativo/NaN e em
  `dynamicMultiplier < 1` — é bug de quem chama, não dado válido (decisão: não clampar em
  silêncio, porque este módulo também vai validar entrada de API um dia).
- `resolvePlatformFeeTier(tiers, standing)`: entre as faixas cujos TRÊS critérios (dias, corridas,
  nota) são atendidos, pega a de MENOR `feePercent`. Exige uma faixa-base (0/0/0) nos `tiers`
  passados — sem ela, motorista abaixo de tudo faz a função LANÇAR em vez de inventar uma taxa.
  Os cortes exatos (quantos dias/corridas/nota por faixa) **não foram decididos pelo dono ainda**
  (decisão 3 do S0 segue em aberto) — por isso as faixas são sempre entrada, nunca constante fixa
  no módulo.
- `splitFare(totalCents, feePercent)`: `platformCents = round(total * fee/100)`;
  `driverPayoutCents = total - platformCents` (RESTO, não um segundo arredondamento) — garante que
  as duas partes somem exatamente o total. Testado com `splitFare(1001, 22.5)` (225,225 → 225 +
  776 = 1001).
- Export aditivo em `packages/domain/src/index.ts` (só acrescentei as duas linhas de export no
  fim, nada mais mudou nesse arquivo — respeita a zona combinada com a Nova, que está conferindo
  `packages/*` em outra branch).
- Teste: `packages/domain/test/fare.test.ts`, 14 casos cobrindo os 3 pedidos do briefing (mínimo,
  dinâmica, arredondamento) + bordas de `resolvePlatformFeeTier` (exatamente no limite, falta só
  um critério, sem faixa-base). 44/44 testes do pacote passando, typecheck limpo.

**2. `tools/simulador-tarifa/` — página HTML autocontida, sem build nem servidor para o dono:**
- `build.mjs` empacota `packages/domain/src/index.ts` inteiro (não só `fare.ts`) com **esbuild**
  (`format: iife`, `globalName: VuumboraDomain`) em `domain.bundle.js`. **Achado útil: `esbuild`
  está disponível via `npx esbuild` embora não conste como dependência direta do repositório**
  (é transitivo de algo no monorepo) — não precisei instalar nada. `import type` em `geo.ts` é
  erasado pelo esbuild, então bundlar `index.ts` não traz nenhum tipo, só runtime.
  **Rodar `node tools/simulador-tarifa/build.mjs` de novo sempre que `packages/domain/src/**`
  mudar** — o bundle é gerado, não fonte; nada o recompila sozinho.
- `index.html` carrega `domain.bundle.js` com `<script>` comum (não `type="module"` — módulos ES
  via `file://` têm restrição de CORS em alguns navegadores; IIFE evita o problema de propósito).
  Usa `VuumboraDomain.calculateFare/resolvePlatformFeeTier/splitFare/toTripRange` ao vivo, a cada
  `input`/`change` dos campos.
- **Coluna "ganho que apareceria na oferta" (lembrete da Nova, PP-12):** calcula `toTripRange`
  (mesma função do contrato de oferta real) sobre a corrida típica, roda `calculateFare` nos dois
  extremos da faixa (km/duração mínimos e máximos) e `splitFare` nos dois totais — mostra o
  INTERVALO que o motorista veria antes de aceitar, lado a lado com o ganho exato da mesma linha.
  É assim que o dono avalia se o intervalo já é estreito demais e entrega o km de volta.
- Erros de validação do domínio (ex.: dinâmica < 1) aparecem num banner na página, sem travar o
  resto do formulário — `recompute()` inteiro dentro de `try/catch`.
- **Armadilha de layout resolvida:** com `main{max-width:1200px}` a última coluna da tabela de
  resultado ficava cortada no meio do texto em telas comuns (1280px), mesmo havendo
  `overflow-x:auto` no wrapper — o div tinha overflow de verdade, mas sem indicação visual nenhuma
  pro dono (que não é técnico) perceber que dava pra arrastar. Resolvido com três mudanças juntas:
  `max-width:1400px`, padding mais enxuto na tabela de resultado, e uma dica (`#scrollHint`) que só
  aparece quando `table.scrollWidth > wrapper.clientWidth` de verdade (medido em JS a cada
  `recompute()`, não um texto fixo sempre visível). Prova real via Playwright com
  `file://.../index.html` (não dá pra usar `detectDevServers`, a página não tem servidor): 1600px
  cabe as 3 faixas padrão sem cortar nada; ao adicionar uma 4ª faixa em 1280px a dica aparece
  corretamente. Ver [[feedback_testes_e_edicao_armadilhas_s1]] para outras pegadinhas de teste do
  projeto (essa é nova, específica de página HTML standalone, não de API).

**Números pré-preenchidos são EXEMPLO de propósito** (tarifa base R$5, km R$1,80, minuto R$0,35,
mínimo R$8, dinâmica ×1,3, faixas 25/22,5/20%) — aparecem com aviso no topo da página. Não são
recomendação de preço; servem só para o dono mexer até os números fazerem sentido.

**Reaproveitável depois:** quando a decisão 7 fechar os cortes reais das faixas e a cotação do M4
for implementada, `calculateFare`/`resolvePlatformFeeTier`/`splitFare` já existem testados — a
rota de cotação só precisa chamá-los com as tarifas reais, não reescrever a conta.

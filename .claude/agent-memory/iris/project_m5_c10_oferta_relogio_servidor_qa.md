---
name: project-m5-c10-oferta-relogio-servidor-qa
description: QA da M5-C10 (motorista, 9167563) — contador da oferta por relógio do servidor provado por clique próprio + mutação; achado pré-existente M06 valor cortado a 320px (card tem overlap decorativo, mas só a variante texto-longo corta o TEXTO legível)
metadata:
  type: project
---

APROVADO (ver handoff completo para o Atlas). Três coisas que valem registrar para a próxima vez que mexer em M05/M06/driverRideClient:

**Scroll do AppShell FUNCIONA — não repetir a alegação "sem rolagem disponível" sem medir.** A Lyra reportou M06@320 com `devEstado=texto-longo` sem rolagem; medi com `page.mouse.wheel` (contexto `hasTouch:true`) e o conteúdo rola de verdade (ScrollView real, `AppShell scroll`), resolvendo o overlap. O que É real: no REPOUSO (sem gesto nenhum), a 320px, o cartão "Ganho estimado" fica atrás do rodapé fixo — mas só o FUNDO do cartão no estado padrão (14px de decoração, texto "R$ 18,90" continua 100% legível, 3px de folga); no estado `texto-longo` o TEXTO em si ("R$ 1.234,56") perde ~20px de altura (uns 36% da caixa) por trás do rodapé, só a metade de cima dos dígitos aparece. Prova: `getBoundingClientRect()` de `[data-testid="oferta-valor"]` vs `[data-testid="oferta-footer"]`, nas 4 larguras — só ocorre em 320px, zero em 360/390/430.

**Pré-existente, não da C10: provado algebricamente, não só lendo o diff.** `startNewOfferCycle` usa o MESMO valor (`1890` centavos, mesmos bairros "Lagoa Nova"/"Tirol") antes e depois da C10 para o estado padrão — o DOM renderizado é byte-a-byte idêntico, então qualquer overlap no estado padrão já existia. O diff da C10 (`git show 9167563 -- oferta.tsx`) também não toca `const styles` nem o JSX dos cartões, só a origem dos dados.

**Mutação própria no contador de relógio (não reaproveitei a da Lyra):** removi `- getServerClockOffsetMs()` (deixei `- 0`) em `oferta.tsx`, subi Metro fresco (processo novo por chamada do meu `dev-server.mjs`, sem o perigo do fast-refresh preso), e `?devSkewMs=30000` mostrou "45s" no load (errado). Revertido, voltou a "15s". Com a correção, três cenários (+30s, -30s, 0) convergem no MESMO instante real de expiração (±2s de tolerância da varredura) e aceitar a oferta com ±30s de desvio navega para `/corrida` com sucesso nos dois sentidos.

Ver [[feedback-harness-onda4]] (ainda vale: `CI=1 expo start` não recarrega sozinho — por isso sempre subi um processo NOVO por rodada, nunca reaproveitei um Metro antigo depois de editar o arquivo).

## Revalidação do fix C10b (10349c9) — REPROVADO

A Lyra corrigiu certo o que ela mediu (padrão/sem-rede/texto-longo a 320×568: 37px→0, folga de 6-29px conforme o texto; as outras 3 larguras continuam 0). Varri os OUTROS estados que ela avisou não ter medido (`aceitando`, `tomada`, `expirou`, `cancelada`, `zero`, `erro-rede`) nas 4 larguras — 32 combinações, script próprio medindo `[data-testid="oferta-valor"]` vs o rodapé real (`oferta-footer`/`oferta-revogada-footer"`) via `getBoundingClientRect()`.

**Achado: `?devEstado=erro-rede` a 320×568 ainda sobrepõe — 25px, e desta vez o valor fica TOTALMENTE invisível** (não só a metade de baixo dos dígitos: o `InlineAlert` "Sem conexão. Tentando de novo…" dentro do rodapé come a altura que sobrou, e o cartão de valor nem aparece antes dele). Root cause diferente da que a Lyra atacou: aqui não é o bairro longo que cresce o bloco de cima, é o PRÓPRIO rodapé que cresce (alerta extra dentro de `FooterActions`), e o ajuste dela (`cardsBlockCompact`/`valueCardCompact`, fixo) não reage a isso.

**Não é regressão — é melhora incompleta.** Reconstruí a versão PRÉ-C10b de `oferta.tsx` (`git show 9167563:...`), apliquei por cima, medi o MESMO estado: overlap de 56px antes (pior que os 25px de agora). Confirma que o fix ajudou mas não fechou esse estado — ele nunca foi testado nele.

Resto da varredura: zero overlap em TODOS os outros 31 pontos (incluindo `tomada`/`expirou`/`cancelada`, que trocam o rodapé pelo de "Voltar ao painel"). Sonda automatizada (padrão/sem-rede, M05/M05b/M06, 4 larguras) depois do fix: zero `alvosPequenos`/`textoTruncado`/`contrasteReprovado`/`sobreposicoes` — o aperto de espaçamento não criou alvo pequeno nem texto espremido em NENHUMA largura.

Ver [[feedback-medir-estado-por-estado-nao-so-o-reportado]].

## 3ª revalidação (155a329) — APROVADO, com ressalva para rollout da sonda nova

Lyra fechou o `erro-rede` (causa: rodapé engordando, não o bloco de cima) apertando os TRÊS cartões
(`tallFooter`) e construiu `tools/qualidade-tela sonda-rodape` — sonda PERMANENTE pra propriedade
"conteúdo nomeado não nasce atrás do rodapé fixo em repouso".

**Correção**: reconfirmei com roteiro PRÓPRIO — 0 achados em 36 combinações (script ad-hoc +
`node cli.mjs sonda-rodape --telas M06`, o comando oficial). `erro-rede`@320: texto do valor com 21px
de folga do rodapé real (antes: invisível). ETA/rota não truncaram (textos completos, fonte 16px
igual) nem botões encolheram (52×280, igual). Sonda `sondas` (padrão/sem-rede) continua 0 em tudo.

**A sonda nova — validei como código, não só rodei:**
- Mede exatamente o que diz (`getBoundingClientRect`, repouso, sem `scrollBy`) — confirmado lendo
  `probes/rodape-fixo.mjs` inteiro.
- **Mutação própria** (não reusei a da Lyra): desliguei `tallFooter` (`= false` fixo), rodei o CLI
  oficial → acusou EXATAMENTE `erro-rede`@320×568, `oferta-valor` 25px atrás de `oferta-footer` —
  bate com o número que medi a mão na rodada anterior. Revertido, `git diff` limpo.
- **Exclusão do selo de mock** (`/(^|-)(mock-badge|badge)$/`): grep em `apps/driver`+`apps/passenger`
  confirma que só casa testIDs de `MockBadge` — não esconde nada além do pretendido. E o badge REALMENTE
  sobrepõe hoje (6-30px em todo estado@320px, medido SEM o filtro) — a exclusão é intencional, não
  mascarando achado novo.
- **Falso-negativo real que achei, não coberto por mutação nenhuma**: o seletor
  `[data-testid$="-footer"]` não pega `BottomTabBar` (as 3 telas do motorista com aba — M05 índice,
  M12 histórico, M13 perfil — usam `testID="driver-tab-bar"`, não termina em `-footer`). Se alguém
  adicionar `estadosDev` a essas telas sem corrigir o seletor, a sonda roda, acha ZERO rodapés, e
  nunca aponta nada — silenciosamente, sem erro.
- **Falso-positivo real que achei, por teste sintético isolado da sonda** (HTML standalone, não o
  app): uma lista de 20 itens com scroll legítimo (mais alta que a área visível, por design) dispara
  12 "achados" — a sonda não distingue "conteúdo abaixo da dobra que EXISTE PRA SER rolado até" de
  "conteúdo preso atrás de um rodapé fixo". Hoje é inofensivo (só M06 tem `estadosDev`, tela sem
  lista), mas rolar pra uma tela de lista (histórico, por ex.) sem ajustar a heurística (ex.: só
  contar elemento cujo TOPO já está dentro da viewport, não qualquer um cujo fundo passa do topo do
  rodapé) vai inundar de ruído.

**Diagnóstico "sobreposições antiga só pega irmãos tocáveis do mesmo pai": CONFIRMO.** Li
`geometria.mjs` — `tocaveis` filtra só role=button/link/BUTTON/A/tabindex, agrupa por
`el.parentElement` direto, só compara pares DENTRO do mesmo grupo. Cartão de valor (não tocável) e
botões do rodapé (pai muitos níveis abaixo) nunca entram no mesmo grupo — matematicamente impossível
essa sonda pegar "atrás de rodapé fixo" em QUALQUER tela dos dois apps.

**Caso de borda conhecido (erro-rede + revogada ao mesmo tempo): reproduzi de verdade** (deixei o
contador real zerar sem clicar em nada, não um atalho de console) — `tallFooter` continua true
(nunca é resetado por `revokedReason`), mas o rodapé renderizado passa a ser o mais curto
(`oferta-revogada-footer`, sem o alerta) — sobra 144px de folga em vez de 0. Confirmo: conservador,
não defeituoso.

**Para abrir o item de varredura (ponto 3 do Atlas)**: concordo com o diagnóstico geral, mas os DOIS
gaps acima (seletor de rodapé não pega tab bar; heurística não distingue lista legítima de overlap)
precisam de ajuste ANTES de rodar a sonda em telas fora de M06 — senão o resultado é furo silencioso
(telas com tab bar) ou ruído (telas com lista).

Ver [[feedback-validar-sonda-como-codigo]].

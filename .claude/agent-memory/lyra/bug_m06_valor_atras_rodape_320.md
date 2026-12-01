---
name: bug_m06_valor_atras_rodape_320
description: M06 (oferta.tsx) — cartão "Ganho estimado" ficava atrás do rodapé fixo em repouso, só a 320×568 com bairro longo (devEstado=texto-longo). Causa raiz, correção isolada no cartão de valor + cardsBlock, e como medir overlap de cartão x rodapé no AppShell.
metadata:
  type: feedback
---

**Achado da Íris (01/12/2026), separado da aprovação da C10 (M06 contra o mock de verdade).**
A 320×568, com `?devEstado=texto-longo` (bairros de nome longo empurrando o `cardsBlock` pra
baixo), o cartão "Ganho estimado" (`oferta-card-valor`) terminava 37px DENTRO do rodapé fixo
(`oferta-footer`) no estado de REPOUSO — só a metade de cima dos dígitos do valor aparecia. A
rolagem (`AppShell scroll`) resolve por completo (ScrollView de verdade,
[[bug_appshell_scroll_sem_flexgrow]] já corrigido antes) — o defeito é só não ter NENHUMA pista
visual de que há mais conteúdo abaixo, numa tela com 15s de decisão.

**Por que só a 320×568:** é o único tamanho da matriz padrão (320×568/360×800/390×844/430×932)
onde `compactHeight` (`windowHeight < 640`, já existia na tela pra trocar `MoneyText` de
`'display'` para `'heading'`) é `true` — as outras 3 larguras têm altura ≥ 800, sobra de sobra.

**Correção (isolada no cartão de valor + `cardsBlock`, SEM tocar ETA/rota — não faziam parte do
defeito e já truncam por conta própria com `numberOfLines`):**
- `cardsBlockCompact` (`compactHeight && ...`): `gap` de `spacing['2']` (8) pra `spacing['1']` (4)
  entre os 3 cartões.
- `valueCardCompact`: `paddingTop`/`paddingBottom` de `spacing['4']` (16, herdado de `card`) pra
  `spacing['1']` (4) + `marginTop: -spacing['1']` (aperta só o vão ANTES do cartão de valor,
  mantendo o vão ETA↔rota normal).
- `MoneyText size`: `'heading'` (28px) → `'title'` (22px) só quando `compactHeight` (era já
  condicional, só mudou o valor).

**Medido (`getBoundingClientRect` de `oferta-card-valor` x `oferta-footer`, estado de repouso,
SEM rolar):** antes, 320×568 com texto longo: overlap 37px. Depois: overlap 0px, margem 6px
(valor termina em y=426, rodapé começa em y=432). 360/390/430: overlap 0 nos dois (não regrediu).
Estado padrão (texto curto) a 320×568: margem 29px (bem folgada). `tools/qualidade-tela sondas
--telas M06` (`QUALIDADE_TELA_SAIDA_DIR` isolado): zero `sobreposicoes`/`ultrapassaViewport`/
`alvosPequenos`/`textoTruncado`/`contrasteReprovado` nas 8 combinações (4 larguras × padrão/
sem-rede). `npm run check` (boundaries+docker-context+support-channels+sem-cifra+typecheck nos 8
workspaces) verde.

**Como medir overlap de cartão x rodapé fixo do `AppShell`:** o `footer` do `AppShell` é
sibling DEPOIS do `ScrollView` no mesmo container flex (não é `position:absolute`) — então
"atrás do rodapé" não é sobreposição de camada, é o conteúdo da ROLAGEM ultrapassando a altura
visível ANTES de rolar. Para prová-lo: `getBoundingClientRect()` do card e do footer, comparando
`card.bottom` com `footer.top`, SEM chamar nenhum `scrollBy`/`mouse.wheel` — é exatamente o
estado de repouso que importa aqui.

Relacionado: [[project_m06_m10_onda4_padrao_premium]] (onde a tela nasceu),
[[bug_appshell_scroll_sem_flexgrow]] (por que a rolagem em si já funciona),
[[feedback_bootstrap_sessao_mock_qualidade_tela]] (como logar e chegar em `/oferta` sem UI),
[[feedback_sonda_geometria_sobreposicoes_so_mesmo_pai]] (por que a sonda padrão nunca pegaria
nenhum dos 2 ciclos deste bug).

## 2º ciclo (mesmo dia, reprovação da Íris) — causa DIFERENTE: o rodapé é quem cresce

A Íris reprovou de novo: a 320×568, `?devEstado=erro-rede` tinha 25-30px de sobreposição, e desta
vez o "R$ 18,90" ficava TOTALMENTE invisível (pior que o caso 1, onde aparecia a metade de cima).
Ela varreu os 6 `devEstado` que eu não tinha medido no 1º ciclo (32 combinações, 31 em zero) e achou
só esse. **Não era regressão** — ela reconstruiu o commit anterior e mediu 56px ali; eu tinha
melhorado de 56 para 25 sem fechar.

**Causa raiz, bem diferente da do 1º ciclo:** não é o BLOCO DE CIMA crescendo (bairro longo) — é o
PRÓPRIO `oferta-footer` crescendo, porque `acceptNetworkError` insere um `InlineAlert` ("Sem conexão.
Tentando de novo…") DENTRO do `FooterActions`. `erro-rede` não é só atalho de dev: é o caminho REAL
de quando `acceptCurrentOffer()` falha por rede instável — exatamente o momento em que o motorista
mais precisa ver quanto vai ganhar antes de decidir de novo. O aperto fixo do 1º ciclo
(`compactHeight`) não reagia a um rodapé mais alto.

**Correção:** `tallFooter = compactHeight && acceptNetworkError` — reage à CAUSA real (a presença do
alerta no rodapé), não a uma altura medida em runtime; hoje é a ÚNICA coisa que engorda o
`oferta-footer` nesta tela (conferido por leitura: só um `{acceptNetworkError ? <InlineAlert.../> :
null}` dentro do `FooterActions`). Quando `tallFooter`, aperta mais um degrau, ALÉM do que o
`compactHeight` já apertava:
- `cardsBlockTallFooter: { gap: 0 }` (vão zero entre os 3 cartões, não só entre 2).
- `cardTallFooter` (`paddingTop/Bottom: spacing['2']`) aplicado aos 3 cartões (ETA e rota também —
  diferente do 1º ciclo, que deliberadamente não tocava neles; o orçamento de altura só dentro do
  cartão de valor + `cardsBlock` não bastava, sobrava ~14-16px de sobreposição mesmo zerando tudo
  que era permitido tocar ali).
- `valueCardTallFooter`: padding e `marginTop` zerados (o vão já é 0 pelo `cardsBlockTallFooter`).
- `MoneyText size`: `'subtitle'` (18px) em vez de `'title'` (22px).

**Por que NÃO virou medição de layout em runtime (`onLayout`/`measure()`):** cheguei a desenhar essa
rota (medir a posição real do cartão × do rodapé e aplicar `marginTop` dinâmico) mas a álgebra não
fecha: no 1º ciclo eu já tinha zerado o vão entre rota e valor (`marginTop: -spacing['1']` cancelando
o `gap` de `spacing['1']`) — qualquer squeeze ADICIONAL via margem, sem sobrar vão nenhum, empurra o
cartão de valor PARA DENTRO do cartão de rota (sobreposição visual nova, pior que a que eu estava
corrigindo). Só dá pra fechar a conta reduzindo padding/gap de verdade (3 cartões), não só reposicionar
um deles.

**Medido:** `getBoundingClientRect` de `oferta-card-valor`/`oferta-footer`/`oferta-revogada-footer`,
estado de repouso, nos 8 `devEstado` (`aceitando`,`tomada`,`expirou`,`cancelada`,`zero`,`erro-rede`,
`sem-rede`,`texto-longo`) × 4 larguras = 32 combinações, TODAS com overlap 0 (antes: só `erro-rede`
tinha overlap, 30px a 320). `npm run check` verde. Sondas padrão/sem-rede (`geometria`/`texto`/
`contraste`) continuam OK nas 8 combinações — o aperto nos 3 cartões não criou `alvosPequenos` nem
`textoTruncado` novo (ETA/rota não são alvo tocável; `numberOfLines` não depende de padding).

## Sonda permanente (pedido do Atlas — "já voltou 2x, merece rede permanente")

`tools/qualidade-tela/lib/probes/rodape-fixo.mjs` (`sondaConteudoAtrasDeRodapeFixo`): sonda NOVA e
GENÉRICA (não amarrada à M06) — acha todo `[data-testid$="-footer"]` (convenção já usada em ~20
telas dos dois apps, grep confirma) e flagra qualquer `[data-testid]` nomeado (fora do próprio
rodapé, fora de ancestrais dele) cujo `bottom` termina abaixo do `top` do rodapé, em repouso, sem
rolar. Exclui `*-mock-badge`/`*-badge` por nome (achado conhecido e aceito, não é o que esta sonda
caça). `tools/qualidade-tela/lib/run-sonda-rodape.mjs` roda essa sonda contra `tela.estadosDev`
(campo NOVO e opcional em `screens.config.mjs`, lista de `?devEstado=` — hoje só a M06 declara) × 4
larguras. Comando: `node cli.mjs sonda-rodape --telas M06` (sai com código 1 se achar algo).

**Prova por mutação (regra da squad, não pulei):** com `tallFooter` forçado pra `false` (quebra de
propósito, revertido no mesmo turno), a sonda achou EXATAMENTE o caso real — `erro-rede`, 320×568,
30px no cartão / 25px no `oferta-valor` (bate com o número que a Íris reportou). Com o código
corrigido: 0 achados em 36 combinações (9 `estadosDev` × 4 larguras), código de saída 0.

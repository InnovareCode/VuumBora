---
name: project-portao-admin-qualidade-tela-qa
description: QA da extensão do portão de qualidade de tela ao admin (Vulcano, 30/11/2026, árvore de trabalho antes do commit) — APROVADO
metadata:
  type: project
---

Vulcano estendeu `tools/qualidade-tela/` para cobrir `apps/admin` (Vite+React, 4 telas
A01-A04: login, fila de documentos, candidaturas, usuários). Validei a ÁRVORE DE
TRABALHO (nada commitado ainda) e **APROVEI**.

**Provado de ponta a ponta (não só lido):**
- `apps/admin` tem diff ZERO (`git status --short -- apps/admin` vazio) — a ferramenta
  não tocou nenhum app, como prometido.
- `node cli.mjs sondas --app=admin` rodou as 4 telas × 2 estados × 4 tamanhos = 32
  combinações **duas vezes** contra o Vite ao vivo (porta 8203, `--host 127.0.0.1`),
  com achados REAIS e idênticos aos documentados: A04 (usuários) tem 4 "anéis de
  mouse" e até 3 alvos "sem indicador de foco" dependendo do tamanho; A02-A04 têm 1
  caixa cada "sem indicador de foco"; `bannerSemRede.bannerVisivel: false` em TODAS as
  combinações sem-rede (confirma que o admin não tem tratamento de offline — não é a
  sonda cega, é o produto mesmo).
- As duas limitações que o Vulcano declarou são HONESTAS, confirmado por código +
  dado real: `sondaAtivacaoDeLinks` procura `[role="link"]` literal; `<Link>` do
  react-router renderiza `<a href>` nativo SEM esse atributo (não precisa, o navegador
  já trata como link) — por isso `linksComFalhaDeAtivacao`/`linksComControleInvalido`
  saem 0 nas 32 combinações, e não é "zero achados porque está tudo certo". Confirmei
  também que `apps/admin/src` não tem NENHUMA referência a offline/NetworkBanner
  (`grep` vazio) — a ausência de tratamento sem-rede é fato do produto, não bug da
  sonda.
- `autoteste-foco` e `autoteste-semrede` (pré-existentes, não tocados por este diff)
  rodaram com controle negativo de verdade: `autoteste-foco` mostra
  `semanel=false` no alvo sem anel (reprova de propósito) com os outros 11 aprovando;
  `autoteste-semrede` mostra 3 perfis (`conserta`, `so-change`, `surdo`) com
  `soReageAoChange`/achado batendo o esperado em cada um.
- Todo comando documentado em `docs/qualidade-tela.md` testado e bateu com a
  descrição: `ajuda`, `capturar --telas=A01`, `sondas --app=admin`,
  `lado-a-lado --app=admin` (pula as 4 por falta de prancha, código 0), o comando de
  override `VITE_API_MODE=mock node -e "...vite.loadEnv..."` (saída idêntica à do
  doc), e a precedência `--telas` > `--app` quando os dois vêm juntos.
- Nenhum servidor sobrou escutando em NENHUMA das rodadas (`netstat` limpo em 8201-8203
  depois de cada uma, mesmo depois do crash abaixo).

**Achado que NÃO bloqueia aprovação, mas vale registrar — ver
[[feedback-target-crashed-timeout-wrapper]]:** a 1ª rodada completa crashou
("Target crashed" dentro de `probes/foco.mjs`, código pré-existente não tocado por
este diff) perto de A04. Não reproduziu nas 2 tentativas seguintes (isolada em A04 só,
e rodada completa de novo, passando pelo mesmo ponto limpo). Ambiente nesta máquina
tinha 40+ processos `chrome.exe` do desktop do dono rodando ao mesmo tempo — mais
provável flakiness de recursos do Chromium headless do que defeito do código do
Vulcano.

Ver também [[project-portao-onda0-brandlogo-regressao]] (primeira vez que o portão
pegou regressão real) e os registros de `feedback_ferramenta_qualidade_tela_*` (Metro
ao vivo vs export estático) — este admin usa Vite, não Metro, então aquelas armadilhas
específicas do Expo não se aplicam aqui.

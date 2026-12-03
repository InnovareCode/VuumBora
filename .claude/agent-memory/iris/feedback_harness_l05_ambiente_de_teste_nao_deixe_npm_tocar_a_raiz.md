---
name: feedback-harness-l05-ambiente-de-teste-nao-deixe-npm-tocar-a-raiz
description: npm install de ferramenta de teste (Playwright) rodado sem isolar diretório mutou package.json/package-lock.json do monorepo e quebrou tsx do projeto real
metadata:
  type: feedback
---

Ao instalar o Playwright pra medir layout, rodei `npm init -y && npm install playwright` dentro de
`.scratch-iris-l05/` (subpasta do próprio repo). O npm **subiu até achar o `package.json` raiz com
`workspaces`** e tratou a subpasta como parte do monorepo: adicionou `playwright` ao `package.json`/
`package-lock.json` da RAIZ (fora do meu diretório), e um segundo `npm install` "de reparo" ainda chegou a
re-escrever `apps/api/package.json` sozinho (adicionou `@vuumbora/domain": "*"` — possivelmente sincronização
automática de workspace, não pedida por mim). O primeiro sintoma concreto: `node_modules/tsx/dist/preflight.cjs`
sumiu e a API (`tsx watch`) caiu com `MODULE_NOT_FOUND`.

**Por quê:** `npm install` dentro de qualquer subdiretório de um monorepo com `workspaces` não é isolado só
por estar numa pasta própria — ele resolve a árvore inteira a partir da raiz. `--no-save` evita só a escrita
no `package.json` imediato, não evita o npm reescrever o lockfile da raiz nem reorganizar/apagar pacotes
hoisted (tipo `tsx`) durante a reconciliação.

**Como aplicar:** para instalar uma ferramenta de teste ad-hoc (Playwright, etc.), NUNCA rode `npm install`
de dentro do repo — nem numa subpasta "descartável" dele. Instale **fora do repo inteiramente** (o
scratchpad de sessão, fora de `C:/Projetos/...`) com um `package.json` próprio, e aponte pra lá via
`NODE_PATH` (funciona pra `require` CJS) ou, pra ESM (`import`), copie a pasta do pacote já resolvido pra
dentro de um `node_modules/` que fica DENTRO do diretório descartável do repo (que o Node acha subindo a
árvore a partir do próprio script) — nunca deixe o `npm` em si tocar a raiz. Depois de qualquer acidente,
`git diff --stat` em `package.json`/`package-lock.json`/`*/package.json` antes de seguir, e rodar
`npm install` (sem argumento, na raiz) repara `node_modules` sem mudar lockfile JÁ commitado — mas cuidado:
ele pode reintroduzir mudanças de OUTRO agente que estavam só no working tree (uma `npm install` de reparo
reescreveu `apps/api/package.json` sozinha outra vez depois que eu já tinha revertido; segui a instrução do
sistema de "não reverter o que mudou no disco depois que você leu" e deixei, mas é o tipo de efeito colateral
que merece registro explícito no handoff, não silêncio).
